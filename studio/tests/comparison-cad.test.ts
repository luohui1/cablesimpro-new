// Ordinary Studio HTTP API and native sealed plugins. Only the CAD-dependent scenario can skip.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { inputsDigest } from '../host/store.ts';
import { createApp, type App } from '../host/server.ts';
import type { ProductCad } from '../shared/cad.ts';
import type { ProjectView, RunRecord, SpecView } from '../shared/types.ts';

const action = 'run.comparison_cad';
const specId = 'people-mv-8k7-15-yjv22-3c.3x240';
type Side = 'baseline' | 'candidate';
type Compare = { project: string; baseline: string; candidate: string };
type CadResult = { status: 'ready'; cad: ProductCad; spec: string; version: number }
  | { status: 'missing'; reason: string; spec: string; version: number }
  | { status: 'unavailable'; reason: string };

async function open(home: string, signal: { builds: number }, disableGeometry = false) {
  const app = createApp({ home, runtime: null });
  const realCall = app.studio.core.call.bind(app.studio.core);
  app.studio.core.call = <T>(method: string, params?: Record<string, unknown>) => {
    if (method === 'product.geometry') {
      signal.builds++;
      if (disableGeometry) throw new Error('Native worker disabled to prove that a historical read never builds.');
    }
    return realCall<T>(method, params);
  };
  await new Promise<void>(done => app.server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  async function post<T>(id: string, params: object) {
    const res = await fetch(`${base}/api/ops/${id}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params),
    });
    return { status: res.status, body: await res.json() as T & { error?: { code: string; message: string } } };
  }
  async function op<T>(id: string, params: object) {
    const { status, body } = await post<T>(id, params);
    assert.equal(status, 200, `${id}: ${JSON.stringify(body).slice(0, 900)}`);
    return body;
  }
  async function compare(params: Compare, side: Side, generate?: boolean) {
    return op<CadResult>(action, { ...params, side, ...(generate !== undefined && { generate }) });
  }
  async function makeProject(name: string, id = specId) {
    return (await op<ProjectView>('project.create', { name, model_id: id })).meta.id;
  }
  async function rate(project: string) {
    const run = await op<RunRecord>('run.rate', { project });
    assert.equal(run.kind, 'rating');
    assert.equal(run.status, 'succeeded', JSON.stringify(run.summary?.error));
    assert.ok((run.summary?.ampacity?.value_a ?? 0) > 0);
    return run;
  }
  return { app, base, op, post, compare, makeProject, rate };
}

test('comparison opens native CAD for the frozen version on each side, never the current library model', { timeout: 120_000 }, async t => {
  if (spawnSync(process.env.CABLE_STUDIO_PYTHON || 'python', ['-c', 'import cadquery'], { timeout: 15_000 }).status !== 0) {
    return t.skip('Native CadQuery test requires the independently installed CAD plugin dependencies.');
  }
  const home = mkdtempSync(join(tmpdir(), 'cable-comparison-native-'));
  let app: App | undefined;
  const signal = { builds: 0 };
  try {
    const h = await open(home, signal);
    app = h.app;
    const project = await h.makeProject('同型号两次真实修订');
    const original = await h.rate(project);
    const revised = await h.op<{ view: SpecView }>('library.revise', {
      spec: specId, version: 1, values: { insulation_thickness: 4.0 }, note: '在测试隔离库中复算另一种绝缘厚度',
    });
    assert.equal(revised.view.version.number, 2);
    // The current same-model picker intentionally does not rebind the frozen spec.
    // Select another model and then pick the latest revision through the ordinary API.
    await h.op('cable.set', { project, model_id: 'huayuan.yjv22-15kv-185' });
    await h.op('cable.set', { project, model_id: specId });
    const comparison = await h.rate(project);
    assert.equal(comparison.inputs.cable.id, original.inputs.cable.id);
    assert.deepEqual([original.inputs.cable.version, comparison.inputs.cable.version], ['1', '2']);
    assert.notEqual(original.inputs.cable.content_sha256, comparison.inputs.cable.content_sha256);
    await h.op('cable.set', { project, model_id: 'huayuan.yjv22-15kv-150' });
    const before = await h.op<ProjectView>('project.get', { project });
    assert.notEqual(before.parts.cable.id, original.inputs.cable.id);
    const params = { project, baseline: original.id, candidate: comparison.id };
    await h.op('run.compare', params);
    assert.deepEqual(signal, { builds: 0 });
    assert.ok(!existsSync(join(home, 'cad-products')));

    // The other side's existing archive is not a substitute for missing v1.
    const newer = await h.op<ProductCad>('library.geometry', { spec: specId, version: 2 });
    assert.match(newer.model.step_text, /^ISO-10303-21;/);
    const missing = await h.compare(params, 'baseline');
    assert.equal(missing.status, 'missing');
    assert.deepEqual([missing.spec, missing.version], [specId, 1]);
    assert.ok(missing.reason.length > 0);
    const exactNewer = await h.compare(params, 'candidate');
    assert.equal(exactNewer.status, 'ready');
    assert.deepEqual(exactNewer.cad, newer);
    assert.deepEqual(signal, { builds: 1 });

    const exactOlder = await h.compare(params, 'baseline', true);
    assert.equal(exactOlder.status, 'ready');
    assert.deepEqual([exactOlder.spec, exactOlder.version], [specId, 1]);
    assert.equal(exactOlder.cad.content_sha256, original.inputs.cable.content_sha256);
    assert.equal(exactNewer.cad.content_sha256, comparison.inputs.cable.content_sha256);
    assert.match(exactOlder.cad.model.step_text, /^ISO-10303-21;/);
    assert.notEqual(exactOlder.cad.artifact_sha256, exactNewer.cad.artifact_sha256);
    assert.notEqual(exactOlder.cad.model.input_sha256, exactNewer.cad.model.input_sha256);
    assert.deepEqual(signal, { builds: 2 });
    assert.deepEqual(await h.op<ProjectView>('project.get', { project }), before, 'CAD does not change current inputs, runs or revision');

    await app.close();
    app = undefined;
    const restarted = await open(home, signal, true);
    app = restarted.app;
    assert.deepEqual(await restarted.compare(params, 'baseline'), exactOlder);
    assert.deepEqual(await restarted.compare(params, 'candidate', true), exactNewer);
    const raw = await fetch(`${restarted.base}/api/cad-products/${specId}/1?artifact=${exactOlder.cad.artifact_sha256}`);
    assert.equal(raw.status, 200);
    const archived = await raw.json() as ProductCad;
    assert.equal(archived.model.step_text, exactOlder.cad.model.step_text);
    assert.deepEqual(signal, { builds: 2 }, 'read, restart and reused explicit build never recompute an exact archive');
    const archivePath = join(home, 'cad-products', createHash('sha256').update(specId).digest('hex'), '1', exactOlder.cad.artifact_sha256 + '.cad');
    appendFileSync(archivePath, ' ');
    const damaged = await restarted.post(action, { ...params, side: 'baseline', generate: true });
    assert.equal(damaged.status, 409);
    assert.equal(damaged.body.error?.code, 'CAD_ARTIFACT_INVALID');
    assert.deepEqual(signal, { builds: 2 }, 'a damaged archive is not replaced');
  } finally {
    await app?.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test('comparison CAD rejects cross-project, mismatched and missing snapshots without a substitute', { timeout: 90_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'cable-comparison-rejections-'));
  let app: App | undefined;
  const signal = { builds: 0 };
  try {
    const h = await open(home, signal);
    app = h.app;
    const project = await h.makeProject('使用有来源的波纹护套参考结构', 'public.qifan.yjlw03-110kv-800');
    const baseline = await h.rate(project);
    await h.op('cable.set', { project, model_id: 'huayuan.yjv22-15kv-240' });
    const candidate = await h.rate(project);
    const other = await h.makeProject('另一个工程');
    const foreign = await h.rate(other);
    const params = { project, baseline: baseline.id, candidate: candidate.id };

    assert.ok(!app.studio.agentOperations().some(op => op.id === action));
    await assert.rejects(async () => app!.studio.invoke(action, { ...params, side: 'baseline' }, { by: 'agent' }), { status: 403 });
    const outside = await h.post(action, { ...params, candidate: foreign.id, side: 'baseline', generate: true });
    assert.equal(outside.status, 404);
    assert.equal(outside.body.error?.code, 'RUN_UNKNOWN');
    assert.deepEqual(signal, { builds: 0 });

    const forged = structuredClone(candidate);
    // A saved record from an incompatible/modified library snapshot must not silently open the same numeric revision.
    forged.inputs.cable.content_sha256 = 'f'.repeat(64);
    forged.inputs_sha256 = inputsDigest(forged.inputs);
    const conflicting = app.studio.store.saveRun(project, forged);
    for (const generate of [false, true]) {
      const blocked = await h.post(action, { ...params, candidate: conflicting.id, side: 'candidate', generate });
      assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
      assert.equal(blocked.body.error?.code, 'COMPARISON_CAD_SOURCE_MISMATCH');
    }
    const absent = structuredClone(candidate);
    absent.inputs.cable.version = '99';
    absent.inputs_sha256 = inputsDigest(absent.inputs);
    const absentRun = app.studio.store.saveRun(project, absent);
    const noVersion = await h.compare({ ...params, candidate: absentRun.id }, 'candidate', true);
    assert.equal(noVersion.status, 'unavailable');
    assert.match(noVersion.reason, /原规格版本/);
    assert.deepEqual(signal, { builds: 0 });
    assert.ok(!('cad' in noVersion), 'a missing frozen version must not show a substitute model');
    const notBuilt = await h.compare(params, 'baseline');
    assert.equal(notBuilt.status, 'missing');
    assert.ok(!('cad' in notBuilt), 'ordinary comparison must not compute or fabricate a CAD result');
    assert.deepEqual(signal, { builds: 0 });
    assert.ok(!existsSync(join(home, 'cad-products')));
  } finally {
    await app?.close();
    rmSync(home, { recursive: true, force: true });
  }
});


test('comparison CAD opens the real sourced corrugated sheath only for the frozen snapshot', { timeout: 120_000 }, async t => {
  if (spawnSync(process.env.CABLE_STUDIO_PYTHON || 'python', ['-c', 'import cadquery'], { timeout: 15_000 }).status !== 0) {
    return t.skip('Native CadQuery test requires the independently installed CAD plugin dependencies.');
  }
  const home = mkdtempSync(join(tmpdir(), 'cable-comparison-corrugated-'));
  const signal = { builds: 0 };
  let app: App | undefined;
  try {
    const h = await open(home, signal);
    app = h.app;
    const spec = 'public.qifan.yjlw03-110kv-800';
    const project = await h.makeProject('对比已保存的有来源波纹结构', spec);
    const baseline = await h.rate(project);
    await h.op('cable.set', { project, model_id: 'huayuan.yjv22-15kv-240' });
    const candidate = await h.rate(project);
    const params = { project, baseline: baseline.id, candidate: candidate.id };
    const result = await h.compare(params, 'baseline', true);
    assert.equal(result.status, 'ready');
    assert.equal(result.spec, spec);
    assert.equal(String(result.version), baseline.inputs.cable.version);
    assert.equal(result.cad.content_sha256, baseline.inputs.cable.content_sha256);
    assert.match(result.cad.model.step_text, /^ISO-10303-21;/);
    const sheath = result.cad.model.layers.find(layer => layer.role === 'metallic_sheath');
    assert.ok(sheath);
    assert.match(sheath.representation ?? '', /恒壁厚轴向周期波纹.*OCCT B-spline/);
    assert.equal(sheath.solid_count, 1);
    assert.ok(sheath.display_mesh.prototypes.length > 0);
    assert.deepEqual(await h.compare(params, 'baseline'), result);
    assert.deepEqual(signal, { builds: 1 });
  } finally {
    await app?.close();
    rmSync(home, { recursive: true, force: true });
  }
});
