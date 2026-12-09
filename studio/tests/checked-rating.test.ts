// Real browser-facing Studio HTTP with a sealed solver and isolated durable store. No model/provider.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp, type App } from '../host/server.ts';
import type { ProjectView, RatingPreflight, RunRecord } from '../shared/types.ts';

const action = 'run.rate_checked';
const model_id = 'system.cu-xlpe-al-400';
const referenceId = 'prysmian-6-10-yjv22-3c-reference.3x240';
type Preflight = RatingPreflight & { expectedRevision: number };
type Checked = RunRecord & { preflight_revision: number };

async function open(home: string) {
  const app = createApp({ home, runtime: null });
  await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve));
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
  async function refused(id: string, params: object, code: string) {
    const { status, body } = await post(id, params);
    assert.ok(status >= 400 && status < 500, `${id} returned ${status}: ${JSON.stringify(body)}`);
    assert.equal(body.error?.code, code, JSON.stringify(body));
  }
  const project = (name: string, model = model_id) => op<ProjectView>('project.create', { name, model_id: model });
  const preflight = (project: string) => op<Preflight>('run.preflight', { project });
  return { app, base, op, refused, project, preflight };
}

function checkedInput(project: string, preflight: Preflight) {
  assert.match(preflight.evidence.manifest_sha256 ?? '', /^[a-f0-9]{64}$/);
  assert.match(preflight.evidence.inputs_sha256, /^[a-f0-9]{64}$/);
  return { project, expected_revision: preflight.expectedRevision, inputs_sha256: preflight.evidence.inputs_sha256,
    manifest_sha256: preflight.evidence.manifest_sha256! };
}

function forged(digest: string) {
  return (digest[0] === '0' ? '1' : '0') + digest.slice(1);
}

test('checked rating rejects forged or stale evidence, an inapplicable input, and agent access', { timeout: 90_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'cable-checked-negative-'));
  let app: App | undefined;
  try {
    const h = await open(home);
    app = h.app;
    const demo = await h.project('单回路接地');
    const project = demo.meta.id;
    const good = await h.preflight(project);
    assert.equal(good.status, 'limited');
    assert.equal(good.expectedRevision, demo.meta.revision);
    const args = checkedInput(project, good);
    await h.refused(action, { ...args, inputs_sha256: forged(args.inputs_sha256) }, 'CHECKED_RATING_STALE');
    await h.refused(action, { ...args, manifest_sha256: forged(args.manifest_sha256) }, 'CHECKED_RATING_METHOD_CHANGED');

    assert.ok(!app.studio.agentOperations().some(op => op.id === action));
    await assert.rejects(async () => app!.studio.invoke(action, args, { by: 'agent' }), { status: 403 });
    assert.deepEqual(app.studio.store.runs(project), []);

    await h.op('conditions.set', { project, soil_thermal_resistivity: 1.4 });
    assert.ok(app.studio.store.meta(project).revision > args.expected_revision);
    await h.refused(action, args, 'CHECKED_RATING_STALE');
    assert.deepEqual(app.studio.store.runs(project), []);

    const multi = await h.project('缺逐缆损耗的双回路');
    const two = multi.layouts.find(layout => layout.circuits === 2);
    assert.ok(two);
    await h.op('installation.set', { project: multi.meta.id, layout: two.kind });
    const blocked = await h.preflight(multi.meta.id);
    assert.equal(blocked.status, 'blocked');
    assert.ok(blocked.checks.some(check => check.detail.includes('MULTICIRCUIT_ELECTRICAL_MODEL_REQUIRED')));
    await h.refused(action, checkedInput(multi.meta.id, blocked), 'CHECKED_RATING_BLOCKED');
    assert.deepEqual(app.studio.store.runs(multi.meta.id), []);
  } finally {
    await app?.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test('checked simultaneous clicks, retries and restart preserve the exact saved reference run', { timeout: 90_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'cable-checked-reference-'));
  let app: App | undefined;
  try {
    const h = await open(home);
    app = h.app;
    const model = await h.project('6/10 kV 真实参考运行', referenceId);
    const project = model.meta.id;
    await h.op('conditions.set', { project, current_a: 100 });
    const proof = await h.preflight(project);
    assert.equal(proof.status, 'limited');
    const args = checkedInput(project, proof);
    const realCall = app.studio.core.call.bind(app.studio.core);
    let solved = 0;
    app.studio.core.call = <T>(method: string, params?: Record<string, unknown>) => {
      if (method === 'study.rate') solved++;
      return realCall<T>(method, params);
    };

    const [rated, duplicate] = await Promise.all([h.op<Checked>(action, args), h.op<Checked>(action, args)]);
    assert.deepEqual(duplicate, rated);
    assert.equal(rated.status, 'succeeded');
    assert.equal(rated.by, 'human');
    assert.equal(rated.preflight_revision, args.expected_revision);
    assert.equal(rated.inputs_sha256, args.inputs_sha256);
    assert.equal(rated.manifest_sha256, args.manifest_sha256);
    assert.equal(rated.summary?.verification?.passed, true);
    assert.equal(rated.method_card?.tier.tier, 'reference');
    assert.ok(Math.abs((rated.summary?.ampacity?.value_a ?? NaN) - 452.760798) < .002);
    assert.equal(solved, 1, 'one physical solve even for parallel submissions');
    const latest = await h.op<ProjectView>('project.get', { project });
    assert.ok(latest.meta.revision > proof.expectedRevision, 'saving a run bumps the project revision');
    assert.deepEqual(await h.op<Checked>(action, args), rated);
    assert.equal(solved, 1, 'retry does not invoke the solver again');
    assert.equal(app.studio.store.runs(project).length, 1);

    await app.close();
    app = undefined;
    const reopened = await open(home);
    app = reopened.app;
    const get = await fetch(`${reopened.base}/api/projects/${project}/runs/${rated.id}`);
    assert.equal(get.status, 200);
    const saved = await get.json() as Checked;
    assert.deepEqual(saved, rated);
    assert.deepEqual(await reopened.op<Checked>(action, args), saved, 'retry from the original browser payload also works after host restart');
    assert.equal(app.studio.store.runs(project).length, 1);
  } finally {
    await app?.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test('checked rating accepts the ready branch with a reviewed-factory test fixture', { timeout: 90_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'cable-checked-ready-'));
  let app: App | undefined;
  try {
    const h = await open(home);
    app = h.app;
    const { meta: { id: project }, parts } = await h.project('已复核规格测试夹具');
    // The branch requires reviewed private-factory metadata. Pin simulation fixture metadata
    // on this temporary project only; this is not a claim about the demo cable's true origin.
    app.studio.store.writePart(project, 'cable', { ...parts.cable, state: 'factory', review: 'reviewed' });
    const proof = await h.preflight(project);
    assert.equal(proof.status, 'ready', JSON.stringify(proof.checks));
    const args = checkedInput(project, proof);
    const run = await h.op<Checked>(action, args);
    assert.equal(run.status, 'succeeded');
    assert.equal(run.preflight_revision, args.expected_revision);
    assert.equal(run.inputs_sha256, args.inputs_sha256);
    assert.equal(run.manifest_sha256, args.manifest_sha256);
    assert.equal(app.studio.store.runs(project).length, 1);
  } finally {
    await app?.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test('checked rating discards the real solver output if inputs change before persistence', { timeout: 90_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'cable-checked-race-'));
  let app: App | undefined;
  let release = () => {};
  try {
    const h = await open(home);
    app = h.app;
    const { meta: { id: project } } = await h.project('预检完成后并发改参数');
    const args = checkedInput(project, await h.preflight(project));
    let didSolve!: () => void;
    const solved = new Promise<void>(resolve => { didSolve = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const realCall = app.studio.core.call.bind(app.studio.core);
    app.studio.core.call = async <T>(method: string, params?: Record<string, unknown>) => {
      const result = await realCall<T>(method, params);
      if (method === 'study.rate') {
        didSolve();
        await gate;
      }
      return result;
    };

    const pending = h.refused(action, args, 'CHECKED_RATING_STALE');
    await Promise.race([solved, pending.then(() => { throw new Error('Request ended before dispatching the real solver.'); })]);
    try {
      await h.op('conditions.set', { project, current_a: 150 });
    } finally {
      release();
    }
    await pending;
    assert.deepEqual(app.studio.store.runs(project), [], 'a computed but stale result must not be saved');
    const current = checkedInput(project, await h.preflight(project));
    assert.notEqual(current.inputs_sha256, args.inputs_sha256);
    const stored = await h.op<Checked>(action, current);
    assert.equal(stored.inputs_sha256, current.inputs_sha256);
    assert.deepEqual(stored.summary?.operating?.cables.map(c => c.current_a), [150, 150, 150]);
    assert.equal(app.studio.store.runs(project).length, 1);
  } finally {
    release();
    await app?.close();
    rmSync(home, { recursive: true, force: true });
  }
});
