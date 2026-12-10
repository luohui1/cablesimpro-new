import copy
from hashlib import sha256
import json
from pathlib import Path
import sqlite3
import subprocess
import sys

STUDIO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(STUDIO / 'scripts'))
from legacy_migration import archive
from legacy_project import digest, plan_from_history
from backend.kernel.catalogue_core import library, methods, runner, scene, study
from backend.plugin_host.manifest import Manifest


def fixture():
    cable = library.get('system.yjq02-110kv-800')
    installation = scene.default_installation(cable)
    conditions = {**scene.default_conditions(cable), 'currents_a': [417.0]}
    preview = study.preview(dict(name='Legacy 1 m fixture', cable=cable, installation=installation, conditions=conditions))
    raw, _ = runner.manifest(methods.IEC)
    manifest = Manifest.model_validate(raw).model_dump(mode='json', by_alias=True)
    release = digest(manifest)
    snapshot = {'workspace_id': 'ws-orig', 'study_id': 'rs-orig', 'workspace_revision': 5, 'study_revision': 2,
                'definition': {'task': 'rating', 'input_source': 'domain', 'title': 'Legacy 1 m fixture', 'driver': {'kind': 'single'},
                               'method': {'plugin_id': methods.IEC, 'capability': methods.STEADY, 'version': raw['version'],
                                          'release_digest': release}},
                'cases': [{'case_id': 'case-0', 'input': preview['document'], 'parameters': preview['parameters']}],
                'method_manifests': {release: manifest}}
    return snapshot, cable, installation, conditions


def make_archive(path, snapshot):
    old = path / 'legacy.sqlite'
    db = sqlite3.connect(old)
    db.executescript("""
      CREATE TABLE workspaces (id TEXT PRIMARY KEY, revision INTEGER, state TEXT, created TEXT, updated TEXT);
      CREATE TABLE study_runs (id TEXT PRIMARY KEY, workspace TEXT, study TEXT, status TEXT, snapshot TEXT,
                               input_digest TEXT, output_digest TEXT);
      INSERT INTO workspaces VALUES ('ws-orig',5,'{}','2026-12-01','2026-12-01');
    """)
    db.execute('INSERT INTO study_runs VALUES (?,?,?,?,?,?,?)',
               ('run-orig', 'ws-orig', 'rs-orig', 'succeeded', json.dumps(snapshot), digest(snapshot), 'c' * 64))
    db.commit()
    db.close()
    output = path / 'old-archive'
    archive(old, output)
    return old, output


def cli(source, *extra):
    return subprocess.run([sys.executable, '-B', str(STUDIO / 'scripts' / 'legacy_project.py'),
                           '--archive', str(source), '--run-id', 'run-orig', *map(str, extra)],
                          capture_output=True, text=True, encoding='utf-8')


def test_same_physics_is_written_only_with_explicit_apply(tmp_path):
    snapshot, model, installation, conditions = fixture()
    old, source = make_archive(tmp_path, snapshot)
    before = old.read_bytes()
    target = tmp_path / 'studio'
    dry = cli(source)
    assert dry.returncode == 0, (dry.stdout, dry.stderr)
    plan = json.loads(dry.stdout)
    assert plan['status'] == 'ready' and not plan['writes']
    assert not target.exists()
    actual = cli(source, '--apply', '--output', target)
    assert actual.returncode == 0, (actual.stdout, actual.stderr)
    report = json.loads(actual.stdout)
    project = target / 'projects' / report['new_project_id']
    assert json.loads((project / 'cable.json').read_text())['content_sha256'] == model['content_sha256']
    assert json.loads((project / 'installation.json').read_text()) == {'schema': 'cablesim.studio.installation/1', **installation,
                                                                       'spacing_m': snapshot['cases'][0]['input']['sections'][0]['layout_template']['spacing']}
    assert json.loads((project / 'conditions.json').read_text()) == {'schema': 'cablesim.studio.conditions/1', **conditions}
    provenance = json.loads((project / 'legacy-provenance.json').read_text())
    assert provenance['legacy']['run_id'] == 'run-orig'
    assert provenance['legacy']['old_input_sha256'] == digest(snapshot)
    assert provenance['original_domain_input'] == snapshot['cases'][0]['input']
    assert list((project / 'runs').iterdir()) == []
    assert cli(source, '--apply', '--output', target).returncode != 0
    assert cli(source, '--apply', '--output', source / 'inside').returncode != 0
    assert old.read_bytes() == before == (source / 'legacy.sqlite').read_bytes()


def test_refuses_length_change_and_wrong_model_without_writing(tmp_path):
    snapshot, _cable, _installation, _conditions = fixture()
    snapshot['cases'][0]['input']['sections'][0]['length'] = 1000
    source, archived = make_archive(tmp_path, snapshot)
    result = cli(archived, '--apply', '--output', tmp_path / 'does-not-exist', '--model-id', 'system.cu-xlpe-10kv-240')
    assert result.returncode == 2, result.stderr
    assert not (tmp_path / 'does-not-exist').exists()
    assert {i['code'] for i in json.loads(result.stdout)['issues']} >= {'SECTION_LENGTH_UNMAPPED', 'MODEL_IDENTITY_NOT_UNIQUE'}
    assert sha256(source.read_bytes()).hexdigest() == sha256((archived / 'legacy.sqlite').read_bytes()).hexdigest()


def test_wrong_legacy_input_digest_not_accepted():
    snapshot, model, _installation, _conditions = fixture()
    view = {'database_sha256': 'a' * 64, 'records': [{'id': 'run-orig', 'workspace': 'ws-orig', 'study': 'rs-orig',
                                                    'status': 'succeeded', 'snapshot': json.dumps(snapshot), 'input_digest': 'bad'}]}
    try:
        plan_from_history(view, models=[model])
        raise AssertionError('digest was not checked')
    except ValueError as err:
        assert '摘要不匹配' in str(err)
