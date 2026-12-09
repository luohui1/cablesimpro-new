// Read and compare real sealed IEC runs without borrowing changing state from the workbench.
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../host/server.ts';
import type { ProjectView, RatingComparison, RunIndexEntry, RunRecord } from '../shared/types.ts';

test('saved circuit loads, thermal states, and comparison stay bound to the exact original runs', { timeout: 100_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'cable-saved-scope-'));
  const app = createApp({ home, runtime: null });
  try {
    await new Promise<void>(done => app.server.listen(0, '127.0.0.1', done));
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    async function post<T>(id: string, args: object) {
      const response = await fetch(`${base}/api/ops/${id}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args),
      });
      return { status: response.status, body: await response.json() as T & { error?: { code: string } } };
    }
    async function op<T>(id: string, args: object) {
      const result = await post<T>(id, args);
      assert.equal(result.status, 200, `${id}: ${JSON.stringify(result.body).slice(0, 1000)}`);
      return result.body;
    }
    async function create(name: string) {
      return (await op<ProjectView>('project.create', { name, model_id: 'huayuan.yjv22-15kv-240' })).meta.id;
    }
    async function rate(project: string, currents_a: number[]) {
      await op('conditions.set', { project, currents_a });
      const run = await op<RunRecord>('run.rate', { project });
      assert.equal(run.status, 'succeeded');
      assert.equal(run.summary?.verification?.passed, true);
      assert.equal(run.summary?.ampacity?.basis, 'common');
      return run;
    }
    const project = await create('两回路保存时的实际电流');
    await op('installation.set', { project, layout: 'three_core_buried_double' });
    const uniform = await rate(project, [260]);
    const same = await rate(project, [260, 260]);
    const unequal = await rate(project, [320, 180]);
    const changed = await rate(project, [160, 340]); // latest run uses the opposite thermal hotspot
    assert.notEqual(changed.summary?.operating?.hottest_cable, unequal.summary?.operating?.hottest_cable);
    await op('conditions.set', { project, currents_a: [105, 405] }); // unsolved values must not leak into saved comparisons

    const args = { project, baseline: uniform.id, candidate: same.id };
    const equal = await op<RatingComparison>('run.compare', args);
    assert.deepEqual(equal.input_changes, [{ label: '负荷电流输入方式', before: '统一输入', after: '逐回路输入' }]);
    assert.equal(equal.delta_a, 0);
    assert.match(equal.comparison_context ?? '', /不证明/);
    const different = await op<RatingComparison>('run.compare', { ...args, candidate: unequal.id });
    assert.deepEqual(different.input_changes, [
      { label: '第 1 回负荷电流', before: '260 A', after: '320 A' },
      { label: '第 2 回负荷电流', before: '260 A', after: '180 A' },
      { label: '负荷电流输入方式', before: '统一输入', after: '逐回路输入' },
    ]);
    assert.doesNotMatch(JSON.stringify(different), /105 A|405 A/);
    const archived = await fetch(`${base}/api/projects/${project}/runs/${unequal.id}`);
    assert.equal(archived.status, 200);
    const pinned = await archived.json() as RunRecord;
    assert.deepEqual(pinned, unequal);
    assert.deepEqual(pinned.summary?.circuits?.map(circuit => circuit.load_a), [320, 180]);
    const operating = pinned.summary!.operating!;
    const hot = operating.cables.find(state => state.id === operating.hottest_cable);
    assert.equal(hot?.current_a, 320);
    assert.equal(hot?.circuit, pinned.summary?.circuits?.[0].id);
    assert.ok((hot?.losses_w_m.total ?? 0) > 0);
    assert.ok(operating.cables.every(state => state.current_a !== 105 && state.current_a !== 405));

    // Replace a single temporary record file with a genuine run from another project.
    const other = await create('不同工程');
    await op('installation.set', { project: other, layout: 'three_core_buried_double' });
    const foreign = await rate(other, [130, 145]);
    const file = (pid: string, id: string) => join(home, 'projects', pid, 'runs', id, 'record.json');
    const original = readFileSync(file(project, unequal.id));
    copyFileSync(file(other, foreign.id), file(project, unequal.id));
    try {
      const read = await fetch(`${base}/api/projects/${project}/runs/${unequal.id}`);
      assert.equal(read.status, 409);
      assert.equal((await read.json()).error.code, 'RUN_SNAPSHOT_MISMATCH');
      const bad = await post('run.compare', { ...args, candidate: unequal.id });
      assert.equal(bad.status, 409);
      assert.equal(bad.body.error?.code, 'RUN_SNAPSHOT_MISMATCH');
      const ledger = await fetch(`${base}/api/run-index`);
      assert.equal(ledger.status, 200);
      const indexed = await ledger.json() as RunIndexEntry[];
      assert.ok(indexed.some(run => run.id === foreign.id && run.project.id === other));
      assert.ok(!indexed.some(run => run.project.id === project && [foreign.id, unequal.id].includes(run.id)));
      assert.ok(indexed.some(run => run.id === uniform.id && run.project.id === project));
      assert.throws(() => app.studio.store.saveRun(project, unequal), { code: 'RUN_SNAPSHOT_MISMATCH' },
        'never allocate a potentially duplicate saved run number while the ledger is corrupt');
    } finally { writeFileSync(file(project, unequal.id), original); }
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});
