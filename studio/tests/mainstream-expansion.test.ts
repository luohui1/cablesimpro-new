// Exercise additive catalogue migrations through the ordinary browser-facing Studio API.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp, type App } from '../host/server.ts';
import type { MainstreamSeriesSeed } from '../host/library.ts';
import type { BuiltRow, LibraryEntry, ProjectView, RatingPreflight, RunRecord, SeriesSummary, SeriesView, SpecView } from '../shared/types.ts';

const preservedId = 'people-mv-8k7-15-yjv22-3c.3x240';
const oldBundle = /^(?:people-mv-8k7-15-.*-3c|lv-prysmian-yj(?:l)?v)$/;

test('existing catalogue upgrades add new drafts, preserve real revisions, and expose only eligible pilots to rating', { timeout: 150_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'cable-mainstream-expansion-'));
  let app: App | undefined;
  let origin = '';
  async function start() {
    const opened = createApp({ home, runtime: null });
    app = opened;
    await new Promise<void>(resolve => opened.server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(opened.server.address() as AddressInfo).port}`;
  }
  async function close() {
    await app?.close();
    app = undefined;
  }
  async function request<T>(id: string, params: object = {}) {
    const res = await fetch(`${origin}/api/ops/${id}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params),
    });
    return { status: res.status, body: await res.json() as T & { error?: { code: string; message: string } } };
  }
  async function op<T>(id: string, params: object = {}) {
    const { status, body } = await request<T>(id, params);
    assert.equal(status, 200, `${id}: ${JSON.stringify(body).slice(0, 1200)}`);
    return body;
  }
  async function readSpec(spec: string, version?: number) {
    return await op<SpecView>('library.spec.get', { spec, ...(version && { version }) });
  }
  async function refuseRating(spec: string, token: RegExp) {
    const refused = await request('project.create', { name: '不适用普通载流量', model_id: spec });
    assert.equal(refused.status, 422, JSON.stringify(refused.body));
    assert.equal(refused.body.error?.code, 'MODEL_CAD_ONLY');
    assert.match(refused.body.error?.message ?? '', token);
  }
  try {
    // Simulate a v1 host, on an actual pre-existing SQLite file, without invoking the new host readiness path.
    app = createApp({ home, runtime: null });
    const oldEntries = await app.studio.core.call<LibraryEntry[]>('library.bundled');
    app.studio.library.seed(oldEntries, '系统');
    const delivered = await app.studio.core.call<MainstreamSeriesSeed[]>('library.mainstream');
    const originals = delivered.filter(bundle => oldBundle.test(bundle.key));
    assert.equal(originals.length, 6);
    app.studio.library.seedMainstream(originals, '系统');
    const prior = app.studio.library.specView(preservedId);
    assert.equal(prior.version.number, 1);
    const originalValues = Object.fromEntries(prior.structure.filter(v => v.origin === 'table').map(v => [v.key, v.value]));
    const edited = await app.studio.core.call<{ rows: BuiltRow[] }>('structure.build', {
      series: app.studio.library.declaration(prior.series.id),
      rows: [{ ...originalValues, insulation_thickness: 4 }],
    });
    const revised = edited.rows[0];
    assert.ok(revised.ok);
    app.studio.library.revise(preservedId, revised, '本地结构审阅后保留的修改', '本地工程师');
    const before = app.studio.library.specView(preservedId);
    assert.equal(before.version.number, 2);
    assert.equal(before.structure.find(v => v.key === 'insulation_thickness')?.revision?.previous, originalValues.insulation_thickness);
    const priorSeries = app.studio.library.seriesList().map(row => row.id).sort();
    await close();

    await start();
    const catalogue = await op<SeriesSummary[]>('library.series');
    assert.deepEqual(catalogue.filter(row => priorSeries.includes(row.id)).map(row => row.id).sort(), priorSeries);
    const added = catalogue.filter(row => !priorSeries.includes(row.id));
    assert.ok(added.length > 0, 'installed v1 DB must actually gain new series');
    const lvAdded = added.filter(row => row.u0_v === 600 && row.u_v === 1000);
    const mvAdded = added.filter(row => row.u0_v === 6000 && row.u_v === 10000);
    assert.deepEqual(lvAdded.map(row => [row.id, row.cores, row.specs]).sort(), [
      ['s-lv-prysmian-yjlv-3p1', 4, 4],
      ['s-lv-prysmian-yjlv-4p1', 5, 4],
      ['s-lv-prysmian-yjv-3p1', 4, 4],
      ['s-lv-prysmian-yjv-4p1', 5, 4],
    ]);
    assert.deepEqual(mvAdded.map(row => [row.id, row.cores, row.specs]), [['s-prysmian-6-10-yjv22-3c-reference', 3, 2]]);
    assert.ok(app!.studio.library.setting('seeded.mainstream.lv-mixed'));
    assert.ok(app!.studio.library.setting('seeded.mainstream.mv-pilot'));
    assert.deepEqual(await readSpec(preservedId), before);
    assert.equal((await readSpec(preservedId, 1)).version.content_sha256, prior.version.content_sha256);

    const eligible = new Set((await op<LibraryEntry[]>('library.list')).map(row => row.id));
    const saved = new Map<string, { series: string; digest: string; id: string }>();
    const openMv: SpecView[] = [];
    const blockedMv: SpecView[] = [];
    for (const row of added) {
      assert.equal(row.states.draft, row.specs);
      const detail = await op<SeriesView>('library.series.get', { series: row.id });
      assert.equal(detail.job, null);
      assert.equal(detail.reference, null);
      if (row.u_v === 1000) assert.deepEqual(detail.specs.map(item => item.area_mm2).sort((a, b) => a - b), [70, 120, 185, 240]);
      for (const item of detail.specs) {
        assert.equal(item.review, 'draft');
        assert.equal(item.ampacity_a, null);
        assert.ok(!('rating' in item.computed));
        const spec = await readSpec(item.id);
        assert.equal(spec.version.number, 1);
        assert.ok(!('rating' in spec.results));
        saved.set(item.id, { series: row.id, digest: spec.version.content_sha256, id: spec.version.id });
        if (row.u_v === 1000) {
          const main = row.cores - 1;
          const auxiliary = ({ 70: 35, 120: 70, 185: 95, 240: 120 } as Record<number, number>)[item.area_mm2];
          assert.ok(auxiliary);
          const cable = spec.entry.payload.cable_type;
          assert.equal(item.id, `${row.id.slice(2)}.${main}x${item.area_mm2}-1x${auxiliary}`);
          assert.equal(item.key, `${main}×${item.area_mm2}+1×${auxiliary}`);
          assert.equal(cable.construction, 'multi_core');
          assert.equal(cable.cores.length, row.cores);
          assert.deepEqual(cable.cores.map(core => Math.round(core.conductor.nominal_area * 1e6)), [...Array(main).fill(item.area_mm2), auxiliary]);
          assert.ok(cable.cores.every(core => !core.layers.some(layer => layer.role.startsWith('metallic_'))));
          if (item.area_mm2 === 240) assert.ok(Math.abs(spec.entry.summary.outer_diameter_m * 1000 - (main === 3 ? 55.7 : 63.0)) < 1e-8);
          assert.equal(spec.structure.find(v => v.key === 'oversheath_thickness')?.origin, 'series', 'the outer jacket is a design allocation, not a catalogue dimension');
          assert.match(spec.structure.find(v => v.key === 'auxiliary_r20')?.basis ?? '', /上限，不是实测/);
          assert.ok(spec.derivation.locked_reference);
          assert.ok(!eligible.has(item.id));
          assert.ok(spec.rating_restriction);
        } else if (row.u_v === 10000) {
          (eligible.has(item.id) ? openMv : blockedMv).push(spec);
        }
      }
    }
    const lvSpecRows = await Promise.all(lvAdded.map(row => op<SeriesView>('library.series.get', { series: row.id })));
    const lvExample = lvSpecRows[0].specs[0];
    await refuseRating(lvExample.id, /低压|绝对载流量|IEC/);
    const refusedStart = await request('rating.start', { model_id: lvExample.id });
    assert.equal(refusedStart.status, 422);
    assert.equal(refusedStart.body.error?.code, 'MODEL_CAD_ONLY');
    const forbidRewrite = await request('library.revise', { spec: lvExample.id, values: { conductor_diameter: 18.4 }, note: '测试禁止改写参考样件' });
    assert.equal(forbidRewrite.status, 409);
    assert.equal(forbidRewrite.body.error?.code, 'REVISION_UNAVAILABLE');
    assert.deepEqual(await op('project.list'), []);
    assert.deepEqual(openMv.map(spec => spec.spec.area_mm2).sort((a, b) => a - b), [240, 300]);
    assert.deepEqual(blockedMv, []);
    const persisted: [string, string, string][] = [];
    for (const spec of openMv) {
      assert.equal(spec.rating_restriction, undefined);
      assert.equal(spec.entry.reference_model, true);
      assert.ok(spec.derivation.locked_reference);
      assert.match(spec.entry.source, /p19/);
      assert.match(spec.entry.source, /非厂家实测/);
      assert.ok(spec.warnings.some(issue => issue.code === 'ENGINEERING_REFERENCE_ONLY'));
      const diameterMm = spec.spec.area_mm2 === 240 ? 72.8 : 78.4;
      assert.ok(Math.abs(spec.entry.summary.outer_diameter_m * 1000 - diameterMm) < 1e-8);
      const created = await op<ProjectView>('project.create', { model_id: spec.spec.id, name: `6/10 kV 复算 ${spec.spec.name}` });
      const project = created.meta.id;
      await op('conditions.set', { project, current_a: 100 });
      const prep = await op<RatingPreflight>('run.preflight', { project });
      assert.equal(prep.status, 'limited', JSON.stringify(prep.checks));
      assert.ok(prep.checks.some(check => check.label === '参考样件' && /不能作为厂家额定值/.test(check.detail)));
      assert.deepEqual(app!.studio.store.runs(project), []);
      const selection = await request('run.select', { project, target_current_a: 100 });
      assert.equal(selection.status, 422);
      assert.equal(selection.body.error?.code, 'SELECTION_REFERENCE_ONLY');
      assert.deepEqual(app!.studio.store.runs(project), []);
      const publish = await request('library.review', { spec: spec.spec.id, version: 1, action: 'submit' });
      assert.equal(publish.status, 409);
      assert.equal(publish.body.error?.code, 'REVIEW_REFERENCE_ONLY');
      const rated = await op<RunRecord>('run.rate', { project });
      assert.equal(rated.status, 'succeeded', JSON.stringify(rated.summary?.error));
      assert.equal(rated.method_card?.tier.tier, 'reference');
      assert.equal(rated.inputs_sha256, prep.evidence.inputs_sha256);
      assert.equal(rated.manifest_sha256, prep.evidence.manifest_sha256);
      assert.equal(rated.summary?.verification?.passed, true);
      const expected = spec.spec.area_mm2 === 240 ? 452.760798 : 521.521354;
      assert.ok(Math.abs((rated.summary?.ampacity?.value_a ?? NaN) - expected) < 0.002);
      assert.deepEqual(rated.summary?.operating?.cables.map(row => row.current_a), [100]);
      assert.ok((rated.summary?.operating?.cables[0]?.losses_w_m.armour ?? 0) > 0);
      const report = await op<{ url: string }>('report.export', { project, run: rated.id });
      const file = await fetch(origin + report.url);
      assert.equal(file.status, 200);
      assert.match(await file.text(), /不是厂家额定值，不得作为工程签发依据/);
      persisted.push([project, rated.id, rated.inputs_sha256]);
    }

    await close();
    await start();
    assert.deepEqual((await op<SeriesSummary[]>('library.series')).map(row => row.id).sort(), catalogue.map(row => row.id).sort());
    assert.deepEqual(await readSpec(preservedId), before);
    for (const [project, id, digest] of persisted) {
      const res = await fetch(`${origin}/api/projects/${project}/runs/${id}`);
      assert.equal(res.status, 200);
      const run = await res.json() as RunRecord;
      assert.equal(run.inputs_sha256, digest);
      assert.equal(run.summary?.verification?.passed, true);
    }
    for (const [id, frozen] of saved) {
      const spec = await readSpec(id);
      assert.deepEqual([spec.series.id, spec.version.content_sha256, spec.version.id, spec.versions.length], [frozen.series, frozen.digest, frozen.id, 1]);
      assert.ok(!('rating' in spec.results), 'running a project does not publish a rating for the draft');
    }
  } finally {
    await close();
    rmSync(home, { recursive: true, force: true });
  }
});
