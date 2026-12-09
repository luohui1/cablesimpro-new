// Engineer-facing entry for a missing 20 °C DC longitudinal screen resistance in an isolated test workspace.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp, type App } from '../host/server.ts';
import type { Layer, LibraryEntry, ProjectView, RatingPreflight, SeriesView, SpecView } from '../shared/types.ts';

const action = 'library.screen-r20.record';
const bare = 'people-mv-8k7-15-yjlv-3c.3x240';
const armoured = 'people-mv-8k7-15-yjlv22-3c.3x240';
const blocked50 = 'people-mv-8k7-15-yjlv22-3c.3x50';
// Internal, deliberately synthetic test fixture. Never saved as a product seed or reported as a measurement.
const r20_ohm_km = 1.93;
const source = '测试专用的合成电阻夹具 SCREEN-TEST-01，20 °C 直流；不是厂家资料或实测。';
type Screen = Layer & { longitudinal_r20?: number | null; longitudinal_resistance_basis?: string | null };

function screenLayers(entry: LibraryEntry): Screen[] {
  return entry.payload.cable_type.cores.map(core => {
    const matches = core.layers.filter(layer => layer.role === 'metallic_screen');
    assert.equal(matches.length, 1);
    return matches[0];
  });
}

test('only sourced screen R20 for exact eligible aluminium catalogue drafts creates a fresh preflight-checked version', { timeout: 90_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'cable-screen-r20-'));
  let app: App | undefined;
  try {
    app = createApp({ home, runtime: null });
    const calls: string[] = [];
    const realCall = app.studio.core.call.bind(app.studio.core);
    app.studio.core.call = <T>(method: string, params?: Record<string, unknown>) => {
      calls.push(method);
      return realCall<T>(method, params);
    };
    await new Promise<void>(done => app!.server.listen(0, '127.0.0.1', done));
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    async function post<T>(id: string, params: object = {}) {
      const res = await fetch(`${base}/api/ops/${id}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params),
      });
      return { status: res.status, body: await res.json() as T & { error?: { code: string; message: string } } };
    }
    async function op<T>(id: string, params: object = {}) {
      const reply = await post<T>(id, params);
      assert.equal(reply.status, 200, `${id}: ${JSON.stringify(reply.body).slice(0, 1200)}`);
      return reply.body;
    }
    const args = (spec: string) => ({ spec, version: 1, r20_ohm_km, source });
    const read = (spec: string, version?: number) => op<SpecView>('library.spec.get', { spec, ...(version && { version }) });
    const block = async (code: string, params: object) => {
      const rejected = await post(action, params);
      assert.ok(rejected.status >= 400 && rejected.status < 500, JSON.stringify(rejected.body));
      assert.equal(rejected.body.error?.code, code);
      return rejected;
    };
    const before = new Map<string, SpecView>();
    for (const id of [bare, armoured, blocked50]) {
      const view = await read(id, 1);
      before.set(id, view);
      assert.equal(view.version.review, 'draft');
      assert.equal(view.screen_r20_recordable, true);
      assert.match(view.rating_restriction ?? '', /纵向.*电阻/);
      assert.ok(screenLayers(view.entry).every(layer => layer.longitudinal_r20 == null));
      const selection = await post('rating.start', { model_id: id });
      assert.equal(selection.status, 422);
      assert.equal(selection.body.error?.code, 'MODEL_CAD_ONLY');
      assert.deepEqual(view.results, {});
    }
    assert.equal(app.studio.agentOperations().some(op => op.id === action), false);
    await assert.rejects(async () => app!.studio.invoke(action, args(bare), { by: 'agent' }), { status: 403 });

    await block('SCREEN_R20_INVALID', { ...args(bare), source: '   ' });
    await block('INPUT_INVALID', { ...args(bare), r20_ohm_km: 0 });
    for (const id of ['people-mv-8k7-15-yjv-3c.3x240', 'lv-prysmian-yjlv.240', 'huayuan.yjv22-15kv-240']) {
      const old = await read(id);
      const rejected = await block('SCREEN_R20_UNAVAILABLE', args(id));
      assert.equal(rejected.status, 409);
      assert.deepEqual(await read(id), old);
    }
    assert.deepEqual(await op('project.list'), []);
    assert.deepEqual((await read(bare)).versions.map(v => v.number), [1]);

    for (const id of [bare, armoured]) {
      const old = before.get(id)!;
      type Created = { spec: string; version: number };
      // A real simultaneous duplicate must append once (the UI cannot prevent two tabs submitting).
      const responses = await Promise.all([post<Created>(action, args(id)), post<Created>(action, args(id))]);
      const wrote = responses.find(item => item.status === 200);
      const stale = responses.find(item => item.status === 409);
      assert.ok(wrote && stale, JSON.stringify(responses));
      assert.deepEqual(wrote.body, { spec: id, version: 2 });
      assert.equal(stale.body.error?.code, 'VERSION_CHANGED');
      const repeat = await post(action, args(id));
      assert.equal(repeat.status, 409);
      assert.equal(repeat.body.error?.code, stale.body.error.code);
      const prior = await read(id, 1);
      const fresh = await read(id, 2);
      assert.deepEqual(prior.version, old.version);
      assert.deepEqual(prior.entry, old.entry);
      assert.deepEqual(prior.results, old.results);
      assert.equal(prior.rating_restriction, old.rating_restriction);
      assert.deepEqual(fresh.versions.map(v => v.number), [2, 1]);
      assert.equal(fresh.version.review, 'draft');
      assert.equal(fresh.version.content_sha256, fresh.entry.content_sha256);
      assert.notEqual(fresh.version.content_sha256, prior.version.content_sha256);
      assert.equal(fresh.rating_restriction, undefined);
      assert.equal(fresh.screen_r20_recordable, true, 'the current draft permits a source correction');
      assert.equal(prior.screen_r20_recordable, undefined, 'an old page cannot invite a stale write');
      assert.throws(() => app!.studio.library.ratingEntry(id, 1), { code: 'MODEL_CAD_ONLY' });
      assert.equal(fresh.warnings.some(w => w.code === 'CATALOGUE_SCREEN_R20_REQUIRED'), false);
      assert.ok(fresh.version.note.includes('SCREEN-TEST-01') && fresh.entry.source.includes('SCREEN-TEST-01'));
      assert.deepEqual(fresh.events.find(event => event.action === 'screen_r20_recorded')?.detail,
        { from: 1, r20_ohm_km, unit: 'Ω/km', source });
      assert.equal(screenLayers(fresh.entry).length, 3);
      for (const screen of screenLayers(fresh.entry)) {
        assert.ok(Math.abs((screen.longitudinal_r20 ?? NaN) - r20_ohm_km / 1000) < 1e-14, 'Ω/km converted once to Ω/m for all identical phase screens');
        assert.equal(screen.longitudinal_resistance_basis, 'dc');
      }
      const stripped = structuredClone(fresh.entry);
      const beforeScreens = screenLayers(prior.entry);
      screenLayers(stripped).forEach((screen, i) => {
        for (const key of ['longitudinal_r20', 'longitudinal_resistance_basis'] as const) {
          if (Object.hasOwn(beforeScreens[i], key)) Object.assign(screen, { [key]: beforeScreens[i][key] });
          else delete screen[key];
        }
      });
      assert.deepEqual(stripped.payload, prior.entry.payload, 'only the three equivalent screen facts change in the native model');
      assert.deepEqual(fresh.results, {});
      assert.equal((await op<SeriesView>('library.series.get', { series: fresh.series.id })).specs.find(row => row.id === id)?.rating_restriction, undefined);
      assert.ok((await op<LibraryEntry[]>('library.list')).some(entry => entry.id === id && entry.version === '2'));
      await op('rating.start', { model_id: id });
      const project = await op<ProjectView>('project.create', { model_id: id, name: '真实封签预检：合成 R20 测试夹具' });
      assert.deepEqual([project.parts.cable.version, project.parts.cable.content_sha256], ['2', fresh.version.content_sha256]);
      const prep = await op<RatingPreflight>('run.preflight', { project: project.meta.id });
      assert.equal(prep.status, 'limited', JSON.stringify(prep.checks));
      assert.ok(prep.checks.some(row => row.label === '方法适用性' && row.status === 'pass'));
      assert.equal(prep.evidence.cable_content_sha256, fresh.version.content_sha256);
      assert.deepEqual(app.studio.store.runs(project.meta.id), []);
    }

    // A catalogue editor remains useful. A revision changes the physical snapshot, not the old evidence.
    const measured = await read(bare, 2);
    await block('SCREEN_R20_UNCHANGED', { ...args(bare), version: 2 });
    const edited = await op<{ view: SpecView }>('library.revise', {
      spec: bare, version: 2, values: { insulation_thickness: 4 }, note: '改变结构后原电阻出处不能自动复用',
    });
    assert.equal(edited.view.version.number, 3);
    assert.equal(edited.view.screen_r20_recordable, true);
    assert.match(edited.view.rating_restriction ?? '', /纵向.*电阻/);
    assert.notEqual(edited.view.version.content_sha256, measured.version.content_sha256);
    assert.equal((await post('rating.start', { model_id: bare })).body.error?.code, 'MODEL_CAD_ONLY');
    assert.ok(!(await op<LibraryEntry[]>('library.list')).some(entry => entry.id === bare));
    assert.deepEqual(app.studio.library.ratingEntry(bare, 2), measured.entry);
    await block('VERSION_CHANGED', { ...args(bare), version: 2, r20_ohm_km: 2.07 });
    const replacement = '测试专用合成夹具 SCREEN-TEST-02，仅用于修订后结构，非实测。';
    assert.deepEqual(await op(action, { ...args(bare), version: 3, r20_ohm_km: 2.07, source: replacement }),
      { spec: bare, version: 4 });
    const updated = await read(bare, 4);
    assert.deepEqual(updated.versions.map(v => v.number), [4, 3, 2, 1]);
    assert.equal(updated.rating_restriction, undefined);
    assert.ok(updated.version.note.includes('SCREEN-TEST-02'));
    assert.ok(screenLayers(updated.entry).every(layer => layer.longitudinal_r20 === 2.07 / 1000));
    const historic = await read(bare, 2);
    assert.deepEqual(historic.version, measured.version);
    assert.deepEqual(historic.entry, measured.entry);
    assert.equal(historic.rating_restriction, undefined);
    assert.match((await read(bare, 3)).rating_restriction ?? '', /纵向.*电阻/);
    const repaired = await op<ProjectView>('project.create', { model_id: bare, name: '工程改版后独立补录' });
    const repairedPrep = await op<RatingPreflight>('run.preflight', { project: repaired.meta.id });
    assert.equal(repairedPrep.status, 'limited');
    assert.equal(repairedPrep.evidence.cable_content_sha256, updated.version.content_sha256);

    // Correcting the source alone makes a distinct evidence version, even at the same physical digest.
    const previous = await read(armoured, 2);
    assert.deepEqual(await op(action, { ...args(armoured), version: 2, source: replacement }), { spec: armoured, version: 3 });
    const sourceOnly = await read(armoured, 3);
    assert.equal(sourceOnly.version.content_sha256, previous.version.content_sha256);
    assert.notEqual(sourceOnly.version.note, previous.version.note);
    assert.ok(sourceOnly.entry.source.includes(replacement));
    assert.ok(!sourceOnly.entry.source.includes('SCREEN-TEST-01'), 'the current report source must not repeat the corrected measurement');
    assert.equal(sourceOnly.warnings.filter(item => item.code === 'CATALOGUE_SCREEN_GEOMETRY_UNCHANGED').length, 1);
    assert.deepEqual((await read(armoured, 2)).entry, previous.entry);
    assert.equal(app.studio.library.ratingEntry(armoured, 2).version, '2');
    assert.equal(app.studio.library.ratingEntry(armoured, 3).version, '3');

    // Recording a real required input is separate from passing native method applicability.
    // This version can now be considered for preflight, but the independent filler limit still holds.
    assert.deepEqual(await op(action, args(blocked50)), { spec: blocked50, version: 2 });
    assert.deepEqual((await read(blocked50)).versions.map(v => v.number), [2, 1]);
    const project = await op<ProjectView>('project.create', { model_id: blocked50, name: 'R20 已补但填充超出方法' });
    const prep = await op<RatingPreflight>('run.preflight', { project: project.meta.id });
    assert.equal(prep.status, 'blocked');
    assert.ok(prep.checks.some(row => row.status === 'blocked' && /SL_FILLER_GEOMETRY_RANGE/.test(row.detail)));
    assert.deepEqual(app.studio.store.runs(project.meta.id), []);
    assert.ok(calls.includes('study.preflight'));
    assert.ok(!calls.includes('study.rate'), 'recording evidence and preflight do not solve or save a load rating');
  } finally {
    await app?.close();
    rmSync(home, { recursive: true, force: true });
  }
});
