// Ordinary Studio HTTP host, real library/core and an isolated on-disk workspace.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp, type App } from '../host/server.ts';
import type { LibraryEntry, ProjectView, RatingPreflight, RunRecord, SeriesSummary, SeriesView, SpecView } from '../shared/types.ts';

const designated = ['YJV', 'YJV22', 'YJLV', 'YJLV22'].sort();
const isPeopleMv = (row: SeriesSummary) =>
  /人民电缆/.test(row.manufacturer) && row.cores === 3 && row.u0_v === 8700 && row.u_v === 15000
  && designated.includes(row.designation);

test('ordinary host seeds mainstream People catalogue drafts once, then rates only on explicit request', { timeout: 150_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'cable-mainstream-library-'));
  let app: App | undefined;
  let base: string;
  async function start() {
    const opened = createApp({ home, runtime: null });
    app = opened;
    await new Promise<void>(done => opened.server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(opened.server.address() as AddressInfo).port}`;
  }
  async function op<T>(id: string, params: object = {}): Promise<T> {
    const res = await fetch(`${base}/api/ops/${id}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params),
    });
    const raw = await res.text();
    assert.equal(res.status, 200, `${id}: ${raw.slice(0, 1200)}`);
    return JSON.parse(raw) as T;
  }
  try {
    await start();
    const series = await op<SeriesSummary[]>('library.series');
    const legacy = await op<SpecView>('library.spec.get', { spec: 'huayuan.yjv22-15kv-240' });
    assert.equal(legacy.version.review, 'published');
    assert.equal(legacy.derivation.kind, 'bundled');
    const people = series.filter(isPeopleMv);
    assert.deepEqual(people.map(row => row.designation).sort(), designated);
    assert.ok(people.every(row => row.specs === 11 && row.states.draft === row.specs));
    const lv = series.filter(row => row.id.startsWith('s-lv-prysmian-') && row.cores === 1);
    assert.deepEqual(lv.map(row => row.designation).sort(), ['YJLV', 'YJV']);
    assert.ok(lv.every(row => row.u0_v === 600 && row.u_v === 1000 && row.states.draft === 4));
    const lvDetail = await op<SeriesView>('library.series.get', { series: lv[0].id });
    const lvSpec = lvDetail.specs.find(row => row.area_mm2 === 240);
    assert.ok(lvSpec);
    async function refuseRating(specId: string, pattern: RegExp) {
      const unsupported = await fetch(`${base}/api/ops/project.create`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '不可套用的载流量方法', model_id: specId }),
      });
      const refused = await unsupported.text();
      assert.equal(unsupported.status, 422, refused);
      const issue = JSON.parse(refused).error;
      assert.equal(issue?.code, 'MODEL_CAD_ONLY', refused);
      assert.match(issue.message, pattern);
    }
    await refuseRating(lvSpec.id, /低压/);
    assert.deepEqual(await op('project.list'), []);
    const verifyCatalogue = async () => {
      const drafts = new Map<string, SpecView>();
      for (const group of await op<SeriesSummary[]>('library.series')) {
        if (!isPeopleMv(group)) continue;
        const detail = await op<SeriesView>('library.series.get', { series: group.id });
        assert.equal(detail.job, null);
        assert.ok(detail.specs.every(row => row.review === 'draft' && row.ampacity_a === null && !('rating' in row.computed)));
        const candidate = detail.specs.find(row => row.area_mm2 === 240);
        assert.ok(candidate, group.designation);
        const spec = await op<SpecView>('library.spec.get', { spec: candidate.id });
        assert.equal(spec.version.review, 'draft');
        assert.equal(spec.versions.length, 1);
        assert.match(spec.version.content_sha256, /^[a-f0-9]{64}$/);
        assert.equal(spec.entry.payload.cable_type.cores.length, 3);
        assert.ok(!('rating' in spec.results));
        drafts.set(group.designation, spec);
      }
      assert.equal(drafts.size, 4);
      return drafts;
    };
    const frozen = (drafts: Awaited<ReturnType<typeof verifyCatalogue>>) =>
      [...drafts].map(([designation, spec]) => [designation, spec.series.id, spec.spec.id, spec.version.id, spec.version.content_sha256]).sort();
    const prior = frozen(await verifyCatalogue());
    assert.deepEqual(await op('project.list'), []);
    await app!.close();
    app = undefined;
    await start();
    const drafts = await verifyCatalogue();
    assert.deepEqual(frozen(drafts), prior, 'no duplicate imports/versions or replaced entries on reopening the same database');
    assert.deepEqual(await op('project.list'), []);
    assert.equal((await op<SpecView>('library.spec.get', { spec: legacy.spec.id })).version.id, legacy.version.id);
    const selectable = new Set((await op<LibraryEntry[]>('library.list')).map(item => item.id));
    assert.ok(!selectable.has(lvSpec.id));
    const restrictedCopper = 'people-mv-8k7-15-yjv22-3c.3x50';
    const restrictedSpec = await op<SpecView>('library.spec.get', { spec: restrictedCopper });
    assert.equal(restrictedSpec.version.review, 'draft');
    assert.ok(!selectable.has(restrictedCopper));
    await refuseRating(restrictedCopper, /填充|SL_FILLER_GEOMETRY_RANGE/);
    for (const [designation, spec] of drafts) {
      if (designation.startsWith('YJLV')) {
        assert.ok(!selectable.has(spec.spec.id));
        assert.ok(spec.warnings.some(warning => warning.code === 'CATALOGUE_SCREEN_R20_REQUIRED'));
        await refuseRating(spec.spec.id, /屏蔽.*电阻/);
        continue;
      }
      assert.ok(selectable.has(spec.spec.id));
      const created = await op<ProjectView>('project.create', { name: `解析校核 ${designation}`, model_id: spec.spec.id });
      const project = created.meta.id;
      await op('conditions.set', { project, current_a: 200 });
      const before = await op<RatingPreflight>('run.preflight', { project });
      assert.equal(before.status, 'limited', `${designation}: ${JSON.stringify(before.checks)}`);
      assert.deepEqual(app!.studio.store.runs(project), [], 'preflight must not solve or write run history');
      const rated = await op<RunRecord>('run.rate', { project });
      assert.equal(rated.inputs_sha256, before.evidence.inputs_sha256);
      assert.equal(rated.manifest_sha256, before.evidence.manifest_sha256);
      assert.ok(before.checks.some(item => item.label === '方法适用性' && item.status === 'pass'));
      assert.equal(rated.status, 'succeeded', `${designation}: ${JSON.stringify(rated.summary?.error)}`);
      assert.equal(rated.summary?.ampacity?.basis, 'single_circuit');
      assert.ok(Number.isFinite(rated.summary?.ampacity?.value_a) && rated.summary!.ampacity!.value_a > 200);
      const expectedAmpacity = designation === 'YJV22' ? 458.710277 : 483.405894;
      assert.ok(Math.abs(rated.summary!.ampacity!.value_a - expectedAmpacity) < 0.002);
      assert.equal(rated.method_card?.tier.tier, 'reference');
      assert.deepEqual(rated.summary?.operating?.cables.map(row => row.current_a), [200]);
      assert.equal((rated.summary?.operating?.cables[0].losses_w_m.armour ?? 0) > 0, designation === 'YJV22');
      assert.equal(rated.summary?.verification?.passed, true);
    }
    assert.equal((await op<unknown[]>('project.list')).length, 2, 'the two aluminium refusals do not create projects');
    assert.deepEqual(frozen(await verifyCatalogue()), prior, 'project solver results do not approve or rate catalogue drafts');
  } finally {
    await app?.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test('an existing legacy-only workspace gains the mainstream drafts without replacing saved versions', { timeout: 90_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'cable-mainstream-upgrade-'));
  let app: App | undefined;
  const specId = 'huayuan.yjv22-15kv-240';
  try {
    app = createApp({ home, runtime: null });
    // Deliberately construct exactly the legacy startup state before the new import runs.
    const legacy = await app.studio.core.call<SpecView['entry'][]>('library.bundled');
    app.studio.library.seed(legacy, '系统');
    assert.ok(app.studio.library.setting('seeded'));
    assert.ok(!app.studio.library.seriesList().some(isPeopleMv));
    const existing = app.studio.library.specView(specId);
    await app.close();
    app = createApp({ home, runtime: null });
    await app.studio.ready();
    assert.deepEqual(app.studio.library.seriesList().filter(isPeopleMv).map(row => row.designation).sort(), designated);
    assert.deepEqual(app.studio.library.specView(specId), existing);
    assert.deepEqual(app.studio.store.list(), []);
  } finally {
    await app?.close();
    rmSync(home, { recursive: true, force: true });
  }
});
