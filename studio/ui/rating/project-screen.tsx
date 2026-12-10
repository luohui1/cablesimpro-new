// The calculation of one project: what is asked and given along the top, the section drawn from the shown run, the answer
// beside it. The screen shows the shown run as it was computed; conditions changed since then are marked on the givens, and
// the copper button says what comes next: run the check, or take the calculation sheet away.
import { useMutation } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { type InputSection } from '@/agent/preflight-input';
import { fieldModel, fieldNotice } from '@/canvas/field-model';
import { buildScene } from '@/canvas/scene';
import { SectionCanvas } from '@/canvas/section-canvas';
import { useView } from '@/canvas/view';
import { CalculationDownloads } from '@/components/calculation-download';
import { reportFailure } from '@/components/notice';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Icon, Spinner } from '@/kit/icon';
import { PageHeader } from '@/kit/workbench/page';
import { EmptyState } from '@/kit/workbench/premise';
import { api } from '@/state/api';
import { queryClient, useProject, useRun } from '@/state/queries';
import { circuitPair } from '@shared/circuit-layouts';
import { KIND_NAMES } from '@shared/format';
import type { RunRecord } from '@shared/types';
import { CorrectionDialog } from './correction-dialog';
import { DuctGridDialog } from './duct-grid-dialog';
import { Conclusion, type ConclusionState } from './conclusion';
import { change, messageOf, redo, undo, useHistory, type Edit } from './edit';
import { changedGivens, Premise } from './premise';
import { ProjectAgent } from './project-agent';
import { ProjectInspector, type InspectorTab } from './project-inspector';
import { ratingOf } from './rating';
import { RunsDialog, SelectionDialog, SelectionView, SweepDialog, SweepView } from './studies';

function IconAction({ label, icon, ...props }: { label: string; icon: string } & Omit<ComponentProps<typeof Button>, 'children'>) {
  return <Tooltip>
    <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label={label} {...props} />}><Icon name={icon} /></TooltipTrigger>
    <TooltipContent side="bottom">{label}</TooltipContent>
  </Tooltip>;
}

export function ProjectScreen({ projectId, runId, input, expectedRevision }: {
  projectId: string; runId: string | undefined; input?: InputSection; expectedRevision?: number;
}) {
  const navigate = useNavigate();
  const project = useProject(projectId);
  const view = project.data;
  const runs = view?.runs ?? [];
  // A record opened by its address is shown as it was. Otherwise the answer so far: the rating of the conditions as they are,
  // and when there is none the newest rating, which is then out of date.
  const opened = runId ? runs.find(run => run.id === runId) : undefined;
  const ofNow = view ? runs.find(run => run.kind === 'rating' && run.inputs_sha256 === view.inputs_sha256) : undefined;
  const succeededNow = view ? runs.find(run => run.kind === 'rating' && run.status === 'succeeded' && run.inputs_sha256 === view.inputs_sha256) : undefined;
  const shown = opened ?? ofNow ?? runs.find(run => run.kind === 'rating');
  const loaded = useRun(projectId, shown?.id);
  const record = loaded.data;
  const current = Boolean(view && shown && shown.inputs_sha256 === view.inputs_sha256);
  const stale = Boolean(shown && !current);
  /** The address names a record this project does not have. */
  const unknown = Boolean(runId && view && !opened);

  const selected = useView(state => state.selected);
  const history = useHistory();
  const [inspection, setInspection] = useState<InspectorTab>(input ? 'inputs' : 'result');
  // A preflight is tied to its checked revision. Changed or unverified context still opens the real parameters, without alleging a current fault.
  const staleInput = Boolean(input && view && expectedRevision !== undefined && view.meta.revision !== expectedRevision);
  const inputFocus = input && input !== 'all' && expectedRevision === view?.meta.revision ? input : undefined;
  useEffect(() => { if (input) setInspection('inputs'); }, [input, expectedRevision]);
  const [tools, setTools] = useState(false);
  const showInputs = () => {
    setInspection('inputs');
    requestAnimationFrame(() => document.getElementById('project-inspector')?.scrollIntoView({ block: 'nearest' }));
  };
  const [panel, setPanel] = useState<'runs' | 'sweep' | 'select' | 'correction' | 'duct-grid' | null>(null);
  useEffect(() => useView.getState().select(null), [projectId, shown?.id]);

  const toNow = () => void navigate({ to: '/p/$projectId', params: { projectId }, search: {} });
  const toRun = (run: string) => {
    setInspection('result');
    void navigate({ to: '/p/$projectId', params: { projectId }, search: { run } });
  };
  /** One change of the inputs; whatever record was open gives way to the present conditions. */
  const applyEdit: Edit = async (op, params) => {
    const failure = await change(projectId, op, params, true);
    if (!failure && runId) toNow();
    return failure;
  };
  const edited = (failure: Promise<string | null>) => void failure.then(message => message && reportFailure(new Error(message)));
  /** Undo or redo what there is to undo or redo; a record that was open gives way to the present conditions when it worked. */
  const stepBack = (again: boolean) => {
    const state = useHistory.getState();
    if (!(again ? state.future : state.past)[projectId]?.length) return;
    void (again ? redo(projectId) : undo(projectId)).then(failure => { if (!failure && runId) toNow(); });
  };

  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      // A form that is open, or a field being typed in, keeps the keys.
      if (!(event.ctrlKey || event.metaKey) || target.closest('input, textarea, [contenteditable]') || document.querySelector('[role="dialog"]')) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      event.preventDefault();
      stepBack(key === 'y' || event.shiftKey);
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stepBack only reads the history and navigates
  }, [projectId, runId]);

  /** A record just made: kept for reading, and the project read again, so that nothing is decided on the list from before it. */
  const saved = async (made: RunRecord) => {
    queryClient.setQueryData(['run', projectId, made.id], made);
    await queryClient.invalidateQueries({ queryKey: ['project', projectId] });
  };
  const rate = useMutation({
    mutationFn: () => api.op<RunRecord>('run.rate', { project: projectId }),
    onSuccess: async made => { await saved(made); setInspection('result'); toNow(); },
    onError: reportFailure,
  });
  const sheet = useMutation({
    mutationFn: async (run: string) => {
      // The tab is opened inside the click, so the browser does not treat it as a pop-up.
      const tab = window.open('', '_blank');
      try {
        const exported = await api.op<{ url: string }>('report.export', { project: projectId, run });
        if (tab) tab.location.href = exported.url;
      } catch (error) {
        tab?.close();
        throw error;
      }
    },
    onError: reportFailure,
  });

  // What the drawing and the answer are made of. Temperatures are drawn only when the method has a steady state at the saved
  // load; a cable is marked hottest only when the cables differ.
  const rating = ratingOf(record, selected);
  const drawsRecord = Boolean(record && (opened || current));
  const drawsResult = drawsRecord && rating?.moment === 'load';
  const recordScene = record?.document ? buildScene(record.document, rating?.operating, rating?.distinct ? rating.hottest?.id : undefined) : null;
  const showSavedGeometry = Boolean(opened || drawsRecord);
  const scene = showSavedGeometry ? recordScene : view?.preview ? buildScene(view.preview.document, undefined, undefined) : null;
  const field = drawsResult ? fieldModel(record) : null;
  // The drawing calls the cable of a three-core circuit 电缆 or 回路 2; the answer names it for what it is: 三芯电缆 · 回路 1.
  const circuitOf = (id: string) => record?.document?.circuits.find(circuit => circuit.cables.some(item => item.id === id))?.label;
  const names = (id: string) => {
    const name = recordScene?.cables.find(cable => cable.id === id)?.name ?? id;
    if (record?.document?.cable_types[0]?.construction !== 'three_core') return name;
    return `三芯电缆 · ${circuitOf(id) ?? name}`;
  };
  // In a table the circuit alone is enough: the table says these are cables.
  const shortNames = (id: string) => (record?.document?.cable_types[0]?.construction === 'three_core' ? circuitOf(id) : undefined) ?? recordScene?.cables.find(cable => cable.id === id)?.name ?? id;
  const screenName = recordScene?.shape.rings.some(ring => ring.role === 'metallic_sheath') ? '金属套' : '金属屏蔽';

  // Inputs the method cannot take stop the answer of the present conditions; a record that was opened is still its own answer.
  const conclusion: ConclusionState = view?.issue && !opened ? { kind: 'issue', message: view.issue.message }
    : !shown ? { kind: 'empty', others: runs.length > 0 }
    : !record ? (loaded.error ? { kind: 'failed', message: messageOf(loaded.error) } : { kind: 'loading' })
    : rating ? { kind: 'result', record, rating, stale, names, shortNames, screenName, selected, onSelect: useView.getState().select }
    : { kind: 'failed', message: record.summary?.error?.message ?? record.summary?.operating?.error?.message ?? '运行记录里没有可显示的结果。' };

  let status: ReactNode;
  if (drawsResult && record && rating) {
    status = <>
      <span>{record.method_card?.method ?? '载流量'} · {record.plugin_id} {record.plugin_version}</span>
      {rating.summary.operating?.iterations !== undefined && <span className="ml-auto">迭代 {rating.summary.operating.iterations} 次收敛</span>}
    </>;
  } else if (!shown) status = <span>{runs.length > 0 ? '还没有校核，图上只画现在的敷设' : '还没有运行记录，图上只画现在的敷设'}</span>;
  else if (!record) status = <span>{loaded.error ? '读不出这条运行记录' : '正在读取运行记录'}</span>;
  else if (!drawsRecord) status = <span>结果是按改动之前的条件算的，图上只画现在的敷设</span>;
  else status = <span>{rating ? '保存负荷下没有稳态解，图上没有温度' : '这条记录没有结果，图上只画它的敷设'}</span>;

  const exportable = Boolean(shown && shown.status === 'succeeded');
  // The next step: the sheet of a current answer; the way back to it from an older record; otherwise the check itself.
  const next = current && exportable
    ? <Button disabled={sheet.isPending} onClick={() => shown && sheet.mutate(shown.id)}>{sheet.isPending ? <Spinner /> : <Icon name="result/report" data-icon="inline-start" />}导出计算书</Button>
    : opened && (succeededNow || !current)
      ? <Button onClick={toNow}><Icon name="action/arrow-left" data-icon="inline-start" />回到现在的结果</Button>
      : <Button disabled={rate.isPending || !view?.preview} onClick={() => rate.mutate()}>{rate.isPending ? <Spinner /> : <Icon name="run/run" data-icon="inline-start" />}{rate.isPending ? '计算中' : '运行校核'}</Button>;

  const readable = shown && record && (shown.kind === 'sweep' || shown.kind === 'selection') && opened;
  let body;
  if (project.isPending) body = <EmptyState icon="status/pending" title="正在读取工程" description="请稍等。" />;
  else if (project.error || !view) body = <EmptyState icon="status/error" title="打不开这个工程" description={messageOf(project.error)} />;
  else if (unknown) {
    body = <EmptyState icon="status/warning" title="没有这条运行记录" description="地址里的记录不在这个工程里。从页头的“运行记录”选一条，或回到现在。"
      action={<Button variant="outline" onClick={toNow}>回到现在</Button>} />;
  } else if (readable && record.kind === 'sweep') body = <SweepView key={record.id} record={record} />;
  else if (readable) body = <SelectionView record={record} cable={view.parts.cable.id} adopting={history.busy} onAdopt={model => edited(applyEdit('cable.set', { model_id: model }))} />;
  else if (opened && !record && !loaded.error) body = <EmptyState icon="status/pending" title="正在读取运行记录" description="请稍等。" />;
  else {
    const changed = changedGivens(view, record);
    const layout = view.parts.installation.layout;
    const pair = circuitPair(layout);
    const hasOne = pair?.[0] === layout;
    const circuitIds = view.preview?.document.circuits.map(circuit => circuit.id) ?? [];
    const loads = view.parts.conditions.currents_a;
    const circuitEdit = pair && view.parts.cable.summary.construction === 'three_core' && loads.length > 0 &&
      (hasOne ? circuitIds.length === 1 && loads.length === 1 : circuitIds.length === 2 && loads.length <= 2) ? {
      mode: hasOne ? 'duplicate' as const : 'remove' as const,
      pending: history.busy,
      commit: (circuit: string | undefined) => {
        const cut = circuit ? circuitIds.indexOf(circuit) : -1;
        if (!hasOne && cut < 0) return;
        const currents_a = hasOne ? [loads[0], loads[0]] : [loads[1 - cut] ?? loads[0]];
        edited(applyEdit('installation.circuits', { from_layout: layout, layout: hasOne ? pair[1] : pair[0], currents_a, expected_revision: view.meta.revision })
          .then(failure => { if (!failure) useView.getState().select(null); return failure; }));
      },
    } : undefined;
    body = <div className="flex min-h-0 flex-1 flex-col overflow-auto lg:flex-row lg:overflow-hidden">
      <div className="flex min-h-96 min-w-0 flex-1 lg:min-h-0">
        {scene
          ? <SectionCanvas scene={scene} field={field} result={drawsResult} notice={drawsResult ? field ? null : fieldNotice(record?.result.cases.find(item => item.case_id === 'main')) : '没有可显示的温度场，请运行校核或打开已保存的运行记录。'} status={status}
            edit={(opened && !current) || !view.preview ? null : { depth: view.parts.installation.depth_m, spacing: view.preview.layout.spacing, circuitEdit, commit: fields => edited(applyEdit('installation.set', fields)) }} />
          : showSavedGeometry ? <EmptyState icon="status/warning" title="这条记录没有可显示的断面"
            description={loaded.error ? messageOf(loaded.error) : '未保存敷设断面，不用当前工程替代。'}
            action={opened ? <Button variant="outline" onClick={toNow}>回到现在</Button> : undefined} />
          : <EmptyState icon="status/warning" title="现在的输入画不出断面" description={view.issue?.message ?? '在检查器里修改输入。'}
            action={<Button variant="outline" onClick={showInputs}>检查参数</Button>} />}
      </div>
      <ProjectInspector active={inspection} onChange={setInspection} changed={changed.size} historical={Boolean(opened && stale)}
        inputs={<Premise view={view} asked={rating?.summary.ampacity?.basis_name ? `允许电流 · ${rating.summary.ampacity.basis_name}` : '允许电流'} changed={changed} onEdit={applyEdit} focus={inputFocus} inputLink={Boolean(input)} staleInput={staleInput} />}
        result={<Conclusion state={conclusion} onInspect={showInputs} />}
        agent={<ProjectAgent view={view} shown={shown} record={record} names={names} />} />
    </div>;
  }

  // The newest record of any kind names the switcher when there is no rating to show.
  const marked = shown ?? runs[0];
  const openTool = (tool: 'sweep' | 'select' | 'correction' | 'duct-grid') => { setTools(false); setPanel(tool); };
  // Keep the name and marks on their own row at narrow sizes; the controls wrap without squeezing the title.
  return <>
    <PageHeader trail={[{ label: '载流量工程', onClick: () => void navigate({ to: '/workbench', search: { list: true } }) }]} title={view?.meta.name ?? '载流量计算'}
      className="max-lg:flex-wrap max-lg:gap-2 max-lg:px-3 max-lg:[&>div:first-child]:basis-full max-lg:[&>div:first-child>div:last-child]:flex-wrap max-lg:[&_h1]:basis-full max-lg:[&_h1]:whitespace-normal max-lg:[&_h1]:break-words max-lg:[&>div:last-child]:min-w-0 max-lg:[&>div:last-child]:basis-full max-lg:[&>div:last-child]:flex-wrap"
      marks={marked
        ? <>
          <Button variant="outline" size="sm" onClick={() => setPanel('runs')}>
            <Icon name="action/history" data-icon="inline-start" />运行记录 {marked.sequence}{marked.kind === 'rating' ? '' : ` · ${KIND_NAMES[marked.kind]}`}<Icon name="action/chevron-down" data-icon="inline-end" />
          </Button>
          {stale && <Badge variant="attention"><Icon name="status/warning" data-icon="inline-start" />条件已改 · 已过期</Badge>}
        </>
        : view && <Button variant="outline" size="sm" onClick={() => setPanel('runs')} disabled={!runs.length}>
          <Icon name="action/history" data-icon="inline-start" />运行记录
        </Button>}
      actions={view && <>
        <Button variant="outline" size="sm" onClick={() => void navigate({ to: '/air-rating' })}>空气敷设计算</Button>
        <Button variant="outline" size="sm" onClick={() => void navigate({ to: '/periodic-rating' })}>周期负荷温升</Button>
        <IconAction label="撤销上一次改动（Ctrl+Z）" icon="action/undo" disabled={!history.past[projectId]?.length || history.busy} onClick={() => stepBack(false)} />
        <IconAction label="重做（Ctrl+Y）" icon="action/redo" disabled={!history.future[projectId]?.length || history.busy} onClick={() => stepBack(true)} />
        <Popover open={tools} onOpenChange={setTools}>
          <PopoverTrigger render={<Button variant="outline" size="sm" />}><Icon name="nav/settings" data-icon="inline-start" />工程操作<Icon name="action/chevron-down" data-icon="inline-end" /></PopoverTrigger>
          <PopoverContent align="end" className="flex w-44 flex-col gap-1 p-1">
            {!runId && view.parts.cable.summary.construction === 'three_core' && <Button variant="ghost" className="justify-start" onClick={() => openTool('duct-grid')}>
              <Icon name="object/section" data-icon="inline-start" />自定义排管
            </Button>}
            <Button variant="ghost" className="justify-start" disabled={!view.preview} onClick={() => openTool('sweep')}><Icon name="calc/sweep" data-icon="inline-start" />扫一个条件</Button>
            <Button variant="ghost" className="justify-start" disabled={!view.preview} onClick={() => openTool('select')}><Icon name="calc/selection" data-icon="inline-start" />选截面</Button>
            <Button variant="ghost" className="justify-start" onClick={() => openTool('correction')}>GB 50217 校正</Button>
            {opened && current && <Button variant="ghost" className="justify-start" onClick={() => { setTools(false); toNow(); }}><Icon name="action/arrow-left" data-icon="inline-start" />回到当前视图</Button>}
            {exportable && shown && <CalculationDownloads project={projectId} run={shown.id} />}
            {exportable && !current && shown && <Button variant="ghost" className="justify-start" disabled={sheet.isPending} onClick={() => { setTools(false); sheet.mutate(shown.id); }}><Icon name="result/report" data-icon="inline-start" />导出计算书</Button>}
          </PopoverContent>
        </Popover>
      </>}
      primary={view && next} />
    {body}
    {view && !runId && panel === 'duct-grid' && <DuctGridDialog projectId={projectId}
      defaultDepthMm={Math.round(view.parts.installation.depth_m * 1000)} onClose={() => setPanel(null)} />}
    {view && panel === 'correction' && <CorrectionDialog key={view.inputs_sha256} view={view} onClose={() => setPanel(null)} />}
    {view && panel === 'runs' && <RunsDialog runs={runs} shown={shown?.id} current={view.inputs_sha256} onClose={() => setPanel(null)} onOpen={run => { setPanel(null); toRun(run); }} />}
    {view && panel === 'sweep' && <SweepDialog view={view} onClose={() => setPanel(null)} onDone={async made => { await saved(made); setPanel(null); toRun(made.id); }} />}
    {view && panel === 'select' && <SelectionDialog view={view} onClose={() => setPanel(null)} onDone={async made => { await saved(made); setPanel(null); toRun(made.id); }} />}
  </>;
}
