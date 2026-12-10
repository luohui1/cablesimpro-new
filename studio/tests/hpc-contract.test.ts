import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCatalog, parsePlannedFile, parseSubmission, prepareJob, prepareRetryKey, slurmReceipt } from '../ui/compute/hpc-contract.ts';

const plugin = 'cablesim.simulation';
const cap = 'iec-thermal-field';
const catalog = parseCatalog({ status: 'ready', plugins: [{ plugin_id: plugin, version: '1.0.0', capabilities: [cap] }] });
const sample = [{ case_id: 'test-01', input: { schema_version: 'fixture', section: 'test' }, parameters: {} }];
const prepare = (data: unknown, timeout = '3600') => prepareJob(catalog, plugin, cap, JSON.stringify(data), timeout);

test('HPC job accepts the companion of a server-allowlisted capability and bounded case envelope', () => {
  assert.deepEqual(prepare(sample), { plugin_id: plugin, capability: cap, timeout_s: 3600, cases: sample });
  assert.throws(() => prepareJob(catalog, plugin, 'fake', JSON.stringify(sample), '3600'), /服务器允许/);
  assert.throws(() => prepareJob({ ...catalog, status: 'not_configured' }, plugin, cap, JSON.stringify(sample), '3600'), /服务器允许/);
  for (const input of ['-1', '0', '1.5', '86401', 'cats']) assert.throws(() => prepare(sample, input), /超时/);
  assert.equal(prepare(sample, '86400').timeout_s, 86400);
});

test('HPC job rejects duplicate, malformed, empty, oversized, or executable cases', () => {
  for (const bad of [[], {}, [{ case_id: 'wrong slash/', input: { x: 1 } }], [{ case_id: 'a', input: {} }], [
    { case_id: 'a', input: { x: 1 }, parameters: [] },
  ], [sample[0], sample[0]], Array.from({ length: 101 }, (_, i) => ({ case_id: 'case-' + i, input: { x: i } }))])
    assert.throws(() => prepare(bad));
  assert.throws(() => prepare([{ case_id: 'case-1', input: { nested: [{ Executable: 'pass' }] } }]), /禁止/);
  assert.throws(() => prepareJob(catalog, plugin, cap, '[{"case_id":"a","input":{"x":1e309}}]', '5'), /非有限/);
  assert.throws(() => prepare([{ case_id: 'case-1', input: { irrelevant: '人'.repeat(700_000) } }]), /2 MB/);
});

test('HPC retry retains the same key for the same canonical input and is separated by identity and organization', async () => {
  const memory = new Map<string, string>();
  const store = { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => { memory.set(k, v); } };
  const first = await prepareRetryKey(store, 'session-a:organization-a', prepare(sample));
  const reordered = prepareReorderedCase();
  assert.deepEqual(await prepareRetryKey(store, 'session-a:organization-a', reordered), first);
  assert.notEqual((await prepareRetryKey(store, 'session-a:organization-b', prepare(sample))).requestKey, first.requestKey);
  assert.notEqual((await prepareRetryKey(store, 'session-a:organization-a', prepare(sample, '42'))).requestKey, first.requestKey);
  assert.ok(![...memory.keys()].join().includes('test-01'));
  assert.ok(![...memory.values()].join().includes('test-01'));
  function prepareReorderedCase() {
    return prepare([{ case_id: 'test-01', parameters: {}, input: { section: 'test', schema_version: 'fixture' } }]);
  }
});

test('HPC status requires valid metadata and receipts require actual Slurm execution evidence', () => {
  assert.throws(() => parseCatalog({ status: 'ready', plugins: [{ plugin_id: plugin, capabilities: [cap] }] }));
  assert.equal(parseSubmission({ task_id: 'id', status: 'queued', reservation_core_hours: '1.2' }).task_id, 'id');
  assert.throws(() => parseSubmission({ status: 'queued', reservation_core_hours: '1.2' }), /回执/);
  const cases = [{ case_id: 'one', status: 'succeeded' }];
  const summary = { run_id: 'run-a', request_sha256: '1'.repeat(64), cases };
  assert.equal(slurmReceipt({ ...summary, environment: { remote_execution: { backend: 'local' } } }), null);
  assert.equal(slurmReceipt({ ...summary, environment: { remote_execution: { backend: 'slurm' } } })?.caseCount, 1);
});

test('plan file prepares only pinned, allowlisted old inputs; rejects compound or bound historical work', () => {
  const method = { plugin_id: plugin, capability: cap, version: '1.0.0', release_digest: 'digest' };
  const snapshot = { definition: { method, crosschecks: [], driver: { kind: 'batch', selected_case_ids: ['test-01'] } },
    lock: { method }, cases: [...sample, { case_id: 'test-02', input: { immutable: true } }] };
  const prepareFile = (data: unknown) => parsePlannedFile(catalog, JSON.stringify(data), '60');
  assert.deepEqual(prepareFile({ snapshot, integrity: 'verified', output: { status: 'succeeded', cases: ['not inputs'] } }).cases, sample);
  assert.equal(prepareFile(snapshot).source, 'legacy-snapshot');
  const result = prepareFile({ schema: 'cablesim.studio.hpc-plan/1', method, cases: sample });
  assert.deepEqual({ ...result }, { pluginId: plugin, capability: cap, version: '1.0.0', cases: sample, source: 'studio-plan' });
  assert.throws(() => prepareFile(sample), /方法版本/);
  assert.throws(() => prepareFile({ snapshot, integrity: 'corrupt' }), /完整性/);
  assert.throws(() => prepareFile({ ...snapshot, automatic_convergence: {} }), /自动收敛/);
  assert.throws(() => prepareFile({ ...snapshot, lock: { method: { ...method, plugin_id: 'different' } } }), /冻结方法/);
  assert.throws(() => prepareFile({ ...snapshot, definition: { ...snapshot.definition, crosschecks: [{}] } }), /多方法/);
  assert.throws(() => prepareFile({ ...snapshot, definition: { ...snapshot.definition, driver: { kind: 'batch', selected_case_ids: ['missing'] } } }), /不一致/);
  assert.throws(() => prepareFile({ schema: 'cablesim.studio.hpc-plan/1', method: { ...method, version: '0.1.0' }, cases: sample }), /版本/);
  for (const row of [
    { ...sample[0], status: 'succeeded' }, { ...sample[0], method }, { ...sample[0], preflight_error: {} },
    { ...sample[0], parameters: { external_loss_reference: { run_id: 'old-run' } } },
  ]) assert.throws(() => prepareFile({ schema: 'cablesim.studio.hpc-plan/1', method, cases: [row] }), /不能导入/);
});
