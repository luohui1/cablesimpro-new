// Audit packaged library structure and readiness through the normal browser-facing API; no numerical batch runs.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../host/server.ts';
import { cableShape } from '../shared/geometry.ts';
import type { CadCoverageEntry } from '../shared/cad.ts';
import type { LibraryEntry, SeriesSummary, SeriesView, SpecView } from '../shared/types.ts';

test('all packaged specifications have readable descriptions and schematic envelopes; rating and CAD readiness stay independent', { timeout: 90_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'cable-library-readiness-'));
  const app = createApp({ home, runtime: null });
  const calls: string[] = [];
  const realCall = app.studio.core.call.bind(app.studio.core);
  app.studio.core.call = <T>(method: string, params?: Record<string, unknown>) => {
    calls.push(method);
    return realCall<T>(method, params);
  };
  try {
    await new Promise<void>(done => app.server.listen(0, '127.0.0.1', done));
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    async function request<T>(path: string, body?: object, status = 200) {
      const res = await fetch(base + path, body ? {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      } : undefined);
      const value = await res.json() as T;
      assert.equal(res.status, status, `${path}: ${JSON.stringify(value).slice(0, 700)}`);
      return value;
    }
    const op = <T>(id: string, body: object = {}, status = 200) => request<T>('/api/ops/' + id, body, status);
    const all = await op<SeriesSummary[]>('library.series');
    assert.equal(all.length, 17);
    const candidates = new Set((await request<LibraryEntry[]>('/api/library')).map(item => item.id));
    assert.equal(candidates.size, 39);
    const cad = await request<CadCoverageEntry[]>('/api/cad-coverage');
    const cadBySpec = new Map(cad.map(row => [row.spec, row]));
    const restricted = { low: 0, aluminium: 0, filler: 0 };
    let drafts = 0, bundled = 0, screenRecordable = 0, strandRefusals = 0;
    const specs = new Set<string>();
    for (const series of all) {
      const detail = await op<SeriesView>('library.series.get', { series: series.id });
      assert.equal(detail.specs.length, series.specs);
      assert.equal(detail.job, null);
      for (const row of detail.specs) {
        assert.ok(!specs.has(row.id), 'the public row appears only under its own family');
        specs.add(row.id);
        const v = await op<SpecView>('library.spec.get', { spec: row.id, version: row.version });
        assert.equal(v.spec.id, row.id);
        assert.equal(v.series.id, series.id);
        assert.equal(v.version.id, row.version_id);
        assert.equal(v.version.number, row.version);
        assert.equal(v.version.content_sha256, v.entry.content_sha256);
        assert.match(v.version.content_sha256, /^[a-f0-9]{64}$/);
        assert.equal(v.entry.payload.cable_type.cores.length, v.entry.summary.cores);
        const { cable_type: cable, materials } = v.entry.payload;
        // Catalogue/siting envelopes intentionally approximate discrete strands; exact section never does.
        const schematic = cableShape(cable, materials, { schematic: true });
        assert.ok(Number.isFinite(schematic.radius) && schematic.radius > 0, row.id);
        assert.equal(schematic.rings.filter(ring => ring.role === 'conductor').length, v.entry.summary.cores, row.id);
        if (cable.cores[0]?.conductor.form === 'stranded_round') {
          assert.throws(() => cableShape(cable, materials), /stranded_round.*不会以圆形包络冒充真实截面/);
          strandRefusals++;
        }
        assert.ok(v.entry.source.length > 0);
        assert.equal(row.rating_restriction, v.rating_restriction);
        if (v.screen_r20_recordable) screenRecordable++;
        assert.equal(candidates.has(row.id), !row.rating_restriction);
        assert.equal(cadBySpec.get(row.id)?.version, row.version);
        assert.equal(row.ampacity_a, null);
        assert.ok(!('rating' in v.results));
        if (v.version.review === 'draft') {
          drafts++;
          assert.ok(v.structure.length > 0);
        } else {
          bundled++;
          assert.equal(v.version.review, 'published');
          assert.equal(v.derivation.kind, 'bundled');
        }
        if (row.rating_restriction) {
          if (series.u_v === 1000) {
            assert.match(row.rating_restriction, /低压/);
            restricted.low++;
          } else if (/纵向.*电阻/.test(row.rating_restriction)) {
            restricted.aluminium++;
          } else {
            assert.match(row.rating_restriction, /填充.*上限/);
            restricted.filler++;
          }
        }
      }
    }
    assert.ok(strandRefusals > 0, 'the package exercises exact 2D strand refusal independently of schematic mode');
    assert.deepEqual([specs.size, drafts, bundled], [86, 70, 16]);
    assert.deepEqual(restricted, { low: 24, aluminium: 22, filler: 1 });
    assert.equal(screenRecordable, 22, 'only the supported aluminium specs have the recording entry');
    assert.deepEqual(Object.fromEntries([...Map.groupBy(cad, row => row.status)].map(([key, rows]) => [key, rows.length])),
      { reference_verified: 2, unverified: 81, missing_inputs: 3 });
    assert.ok(candidates.has('public.qifan.yjlw03-110kv-800'));
    assert.equal(cadBySpec.get('public.qifan.yjlw03-110kv-800')?.status, 'reference_verified', 'Qifan has current-manifest reference STEP reread evidence, not field certification');
    assert.equal(cadBySpec.get('people-mv-8k7-15-yjv22-3c.3x240')?.status, 'reference_verified');
    for (const model_id of ['lv-prysmian-yjlv-4p1.4x240-1x120', 'people-mv-8k7-15-yjlv-3c.3x240', 'people-mv-8k7-15-yjv22-3c.3x50']) {
      const result = await op<{ error: { code: string; message: string } }>('rating.start', { model_id }, 422);
      assert.equal(result.error.code, 'MODEL_CAD_ONLY');
      const spec = await op<SpecView>('library.spec.get', { spec: model_id, version: 1 });
      assert.equal(result.error.message, spec.rating_restriction);
    }
    const archive = await request<{ error: { code: string } }>('/api/cad-products/huayuan.yjv22-15kv-240/1', undefined, 404);
    assert.equal(archive.error.code, 'CAD_ARTIFACT_NOT_FOUND', 'reference evidence is not a local generated archive');
    assert.deepEqual(app.studio.store.list(), []);
    assert.ok(!existsSync(join(home, 'cad-products')));
    assert.ok(!calls.some(method => method.startsWith('study.') || method === 'product.geometry'), 'reading the catalogue does not start a solver or native CAD worker');
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});
