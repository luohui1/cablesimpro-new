"""Workbench transport regressions; no local solver or SSH execution."""
from uuid import uuid4
import pytest
from backend.kernel.batch_files import atomic,read
from backend.kernel.batch_slurm import SlurmBackend,RemoteDisconnected,allocation_estimate
from backend.plugin_host import PluginHostError
from test_hpc_executor import fixture
from backend.kernel.hpc_executor import HpcExecutor


def test_budget_matches_grouped_allocation_hand_calculation():
    # 10 cases / 3 task slots -> groups 4,4,2; two workers, 3 accounting CPUs.
    result=allocation_estimate({'slurm_parallelism':3,'slurm_cpus_per_task':2,
        'slurm_memory_mb':15000,'slurm_wall_seconds':600},10,{'max_memory_per_cpu_mb':6500})
    assert result['tasks']==3 and result['cpus_per_task']==3
    assert result['wall_seconds']==1200 and result['upper_core_hours']==3


@pytest.mark.parametrize('state',['CANCELLED','TIMEOUT','OUT_OF_MEMORY','NODE_FAIL'])
def test_scheduler_failure_preserves_accounting_without_import(tmp_path,monkeypatch,state):
    executor,directory,plan,_,_,_,remote=fixture(tmp_path,monkeypatch)
    monkeypatch.setattr(remote,'poll',lambda *a:{'terminal':True,'actual_cpu_seconds':123,
        'accounting':[{'JobID':'999_0','State':state}]})
    monkeypatch.setattr(remote,'collect',lambda *a:pytest.fail('Must not import failed allocation'))
    with pytest.raises(PluginHostError) as caught:executor.collect(directory)
    assert caught.value.code=='REMOTE_'+state
    assert read(directory/'execution.json')['actual_cpu_seconds']==123
    assert read(directory/'plan.json')==plan


def test_saved_cancel_intent_is_sent_before_polling(tmp_path,monkeypatch):
    executor,directory,_,_,_,_,remote=fixture(tmp_path,monkeypatch)
    atomic(directory/'cancel-request.json',{'requested':True})
    calls=[]
    monkeypatch.setattr(remote,'cancel',lambda *a:calls.append('cancel'),raising=False)
    executor.collect(directory)
    assert calls==['cancel'] and read(directory/'execution.json')['cancel_requested']


def test_network_loss_keeps_last_job_and_cpu_evidence(tmp_path,monkeypatch):
    atomic(tmp_path/'plan.json',{'id':str(uuid4())})
    atomic(tmp_path/'execution.json',{'job_id':'999','actual_cpu_seconds':42,'slurm_states':['RUNNING']})
    remote=object.__new__(SlurmBackend);remote.root='/cablesim'
    def disconnect(*args):raise RemoteDisconnected('offline')
    monkeypatch.setattr(remote,'call',disconnect)
    with pytest.raises(RemoteDisconnected):remote.poll(tmp_path,str(uuid4()))
    status=read(tmp_path/'execution.json')
    assert status['state']=='disconnected' and status['job_id']=='999' and status['actual_cpu_seconds']==42


@pytest.mark.parametrize('state,expected',[('disconnected',False),('running',False),('collecting',True)])
def test_preflight_retry_requires_confirmed_terminal_failure(tmp_path,state,expected):
    atomic(tmp_path/'execution.json',{'state':state,'slurm_states':['FAILED']})
    assert HpcExecutor.failed_check(tmp_path) is expected


def test_progress_reads_live_scheduler_without_loading_field_archive():
    from contextlib import contextmanager
    from types import SimpleNamespace
    import json
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from backend.kernel.hpc_executor import make_router
    statuses=iter(['running','running','validating'])
    class Database:
        def execute(self,query,parameters):
            assert 'output' not in query
            self.match=parameters==('workspace','study','run')
            return self
        def fetchone(self):
            return {'id':'run','status':next(statuses),'error':None,'snapshot':json.dumps({'definition':{'method':{'plugin_id':'plugin','capability':'field'}}})} if self.match else None
    @contextmanager
    def database():yield Database()
    states=iter(['queued','running','collecting'])
    executor=SimpleNamespace(execution_status=lambda *args:{'backend':'slurm','job_id':'123','state':next(states),'actual_cpu_seconds':3})
    research=SimpleNamespace(store=SimpleNamespace(db=database),executor=executor)
    app=FastAPI();app.include_router(make_router(research))
    with TestClient(app) as client:
        path='/api/workspaces/workspace/studies/study/runs/run/progress'
        assert client.get(path).json()['execution']['state']=='queued'
        assert client.get(path).json()['execution']['state']=='running'
        assert client.get(path).json()['execution']['state']=='validating'
        assert client.get(path.replace('/study/','/other/')).status_code==404


def test_remote_cancellation_replays_receipt_and_waits_for_accounting(tmp_path,monkeypatch):
    import sys
    from contextlib import nullcontext
    from types import SimpleNamespace
    if sys.platform=='win32':monkeypatch.setitem(sys.modules,'fcntl',SimpleNamespace())
    from backend.kernel import batch_remote_agent as agent
    token=str(uuid4());folder=tmp_path/'submissions'/token
    atomic(folder/'submission.json',{'token':token,'job_id':'123'})
    monkeypatch.setattr(agent,'lock',lambda _:nullcontext())
    observed={'terminal':False,'actual_cpu_seconds':12}
    monkeypatch.setattr(agent,'accounting',lambda *_:observed)
    commands=[];monkeypatch.setattr(agent,'command',lambda arguments:commands.append(arguments))
    first=agent.cancel(tmp_path,token)
    assert first['state']=='cancel_requested' and not observed['terminal']
    assert agent.cancel(tmp_path,token)==first and commands==[['scancel','123']]
    observed.update(terminal=True,actual_cpu_seconds=15)
    assert agent.cancel(tmp_path,token)==observed and len(commands)==1
    atomic(folder/'submission.json',{'token':str(uuid4()),'job_id':'123'})
    with pytest.raises(ValueError,match='CANCEL_IDENTITY_MISMATCH'):agent.cancel(tmp_path,token)
    assert len(commands)==1


def test_remote_submit_forwards_and_validates_exclude_nodes(tmp_path,monkeypatch):
    import sys
    from contextlib import nullcontext
    from types import SimpleNamespace
    if sys.platform=='win32':monkeypatch.setitem(sys.modules,'fcntl',SimpleNamespace())
    from backend.kernel import batch_remote_agent as agent
    plan={'id':str(uuid4()),'samples':[{'case_id':'c0'}],
          'execution':{'slurm_cpus_per_task':1,'slurm_wall_seconds':60,'slurm_memory_mb':8192,'slurm_parallelism':1}}
    atomic(tmp_path/'plan.json',plan)
    monkeypatch.setattr(agent,'lock',lambda _:nullcontext())
    calls=[]
    def fake_run(args,**kwargs):
        calls.append(args);return SimpleNamespace(returncode=0,stdout='456\n',stderr='')
    monkeypatch.setattr(agent.subprocess,'run',fake_run)
    token=str(uuid4())
    req=tmp_path/'req.json'
    atomic(req,{'token':token,'indices':[0],'task_groups':[[0]],'retry':False,
                'profile':{'python':'/env/bin/python','partition':'hx1hdnormal',
                           'max_memory_per_cpu_mb':3888,'accounting_cpus_per_task':8,
                           'gres':'dcu:1','exclude_nodes':'a02r2n[07-08],f11r1n02'}})
    saved=agent.submit(tmp_path,req)
    assert saved['state']=='submitted' and saved['job_id']=='456'
    assert calls[0][calls[0].index('--cpus-per-task')+1]=='3'
    assert calls[0][calls[0].index('--gres')+1]=='dcu:1'
    assert calls[0][calls[0].index('--exclude')+1]=='a02r2n[07-08],f11r1n02'
    none_req=tmp_path/'none_req.json'
    atomic(none_req,{'token':str(uuid4()),'indices':[0],'task_groups':[[0]],'retry':False,
                     'profile':{'python':'/env/bin/python','partition':'hx1hdnormal','exclude_nodes':None}})
    assert agent.submit(tmp_path,none_req)['state']=='submitted'
    assert '--exclude' not in calls[1]
    for bad in ('-bad;rm','a02r2..n07','node with space'):
        bad_req=tmp_path/'bad_req.json'
        atomic(bad_req,{'token':str(uuid4()),'indices':[0],'task_groups':[[0]],'retry':False,
                        'profile':{'python':'/env/bin/python','partition':'hx1hdnormal','exclude_nodes':bad}})
        with pytest.raises(ValueError,match='Invalid exclude node list'):agent.submit(tmp_path,bad_req)


def test_slurm_backend_forwards_cluster_scheduling_profile_keys(tmp_path,monkeypatch):
    profile=tmp_path/'profile.json'
    atomic(profile,{'ssh_alias':'scnet','remote_root':'/work1/cablesim/jobs','python':'/work1/env/bin/python',
                    'partition':'hx1hdnormal','gres':'dcu:1','exclude_nodes':'a02r2n07,f11r1n02',
                    'max_memory_per_cpu_mb':3888,'accounting_cpus_per_task':8})
    directory=tmp_path/'plan'
    atomic(directory/'plan.json',{'id':str(uuid4()),'samples':[{'case_id':'c0'}],
                                  'execution':{'slurm_parallelism':1,'slurm_wall_seconds':60,'slurm_memory_mb':8192}})
    remote=SlurmBackend(profile,tmp_path/'ledger.sqlite')
    monkeypatch.setattr(remote,'stage',lambda *_:remote.root+'/run')
    monkeypatch.setattr(remote,'ssh',lambda *_:None)
    uploaded={}
    monkeypatch.setattr(remote,'upload',lambda src,dst:uploaded.update(request=read(src)))
    monkeypatch.setattr(remote,'call',lambda *_: {'state':'submitted','job_id':'789','token':'t'})
    remote.submit(directory,[0])
    forwarded=uploaded['request']['profile']
    assert forwarded['exclude_nodes']=='a02r2n07,f11r1n02'
    assert forwarded['gres']=='dcu:1'
    assert forwarded['max_memory_per_cpu_mb']==3888
    assert forwarded['accounting_cpus_per_task']==8
    profile_plain=tmp_path/'profile_plain.json'
    atomic(profile_plain,{'ssh_alias':'scnet','remote_root':'/work1/cablesim/jobs','python':'/work1/env/bin/python','partition':'dg83'})
    remote_plain=SlurmBackend(profile_plain,tmp_path/'ledger2.sqlite')
    directory2=tmp_path/'plan2'
    atomic(directory2/'plan.json',{'id':str(uuid4()),'samples':[{'case_id':'c0'}],
                                   'execution':{'slurm_parallelism':1,'slurm_wall_seconds':60,'slurm_memory_mb':512}})
    monkeypatch.setattr(remote_plain,'stage',lambda *_:remote_plain.root+'/run')
    monkeypatch.setattr(remote_plain,'ssh',lambda *_:None)
    monkeypatch.setattr(remote_plain,'upload',lambda src,dst:uploaded.update(plain=read(src)))
    monkeypatch.setattr(remote_plain,'call',lambda *_: {'state':'submitted','job_id':'790','token':'t2'})
    remote_plain.submit(directory2,[0])
    assert 'exclude_nodes' not in uploaded['plain']['profile']


def test_remote_worker_early_input_rejection_collects_cleanly(tmp_path,monkeypatch):
    from pathlib import Path
    from types import SimpleNamespace
    from backend.kernel import hpc_run_worker as worker
    from backend.plugin_host import Executor
    from backend.plugin_host.registry import Registry
    repo=Path(__file__).resolve().parents[1]
    manifest_json=read(repo/'plugins/cablesim.simulation/plugin.json')
    run_dir=tmp_path/'run'
    plan={'id':str(uuid4()),'plugin_id':'cablesim.simulation','capability':'transient-temperature','phase':'run',
          'plugin_manifest':manifest_json,'cases':[{'case_id':'case-001','input':{},'parameters':{}}],
          'samples':[{'case_id':'research-run'}],'case_array':False,'runtime_sha256':'','timeout_s':30}
    runtime=run_dir/'runtime';(runtime/'plugins').mkdir(parents=True)
    # Build an empty-manifest runtime dir and let worker invoke real Executor.run() input contract validation.
    import shutil
    shutil.copytree(repo/'plugins/cablesim.simulation',runtime/'plugins/cablesim.simulation')
    runtime_manifest={'files':{}}
    plan['runtime_sha256']=worker.digest(runtime_manifest)
    atomic(runtime/'runtime-manifest.json',runtime_manifest)
    atomic(run_dir/'plan.json',plan)
    atomic(run_dir/'integrity.json',{'plan_sha256':worker.digest(plan)})
    monkeypatch.setenv('SLURM_JOB_ID','12345')
    monkeypatch.setenv('SLURM_JOB_NODELIST','node01')
    monkeypatch.setattr(worker,'Registry',lambda root,discover=False:Registry(root,discover=False))
    monkeypatch.setattr(worker,'Executor',lambda reg,jobs_root,process_runner:Executor(reg,jobs_root=jobs_root,verify=False,process_runner=process_runner))
    monkeypatch.setattr('sys.argv',['hpc_run_worker.py',str(run_dir)])
    assert worker.main()==0
    status=read(run_dir/'raw/status.json')
    assert status['state']=='completed'
    class FakeBackend:
        def __init__(self,*a,**kw):pass
        def submit(self,*a):return {'job_id':'12345','token':'tok'}
        def poll(self,*a):return {'terminal':True,'actual_cpu_seconds':1,'accounting':[{'JobID':'12345_0','State':'COMPLETED'}]}
        def collect(self,*a):return {'status':status,'evidence':str(run_dir/'raw')}
    monkeypatch.setattr('backend.kernel.hpc_executor.SlurmBackend',FakeBackend)
    ex=HpcExecutor(SimpleNamespace(registry=None),root=tmp_path)
    collected=ex.collect(run_dir)
    assert collected.environment['executed'] is False
    assert collected.environment['reason']=='input-contract-rejected'
    assert len(collected.cases)==1 and collected.cases[0].status=='failed'
    assert collected.cases[0].error['code']=='INPUT_INVALID'
