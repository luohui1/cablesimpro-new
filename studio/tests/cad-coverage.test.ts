import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../host/server.ts';
import type { CadCoverageEntry } from '../shared/cad.ts';
import { cadCoverage } from '../host/cad-coverage.ts';
import type { Library } from '../host/library.ts';

test('CAD index includes every saved specification without promising geometry for incompatible inputs', async () => {
  const home = mkdtempSync(join(tmpdir(), 'cable-cad-index-'));
  const app = createApp({ home, runtime: null });
  try {
    await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve));
    const address = app.server.address();
    assert.ok(address && typeof address !== 'string');
    const response = await fetch(`http://127.0.0.1:${address.port}/api/cad-coverage`);
    assert.equal(response.status, 200);
    const rows = await response.json() as CadCoverageEntry[];
    assert.equal(new Set(rows.map(row => row.spec)).size, rows.length);
    const legacy = rows.filter(row => /^(system\.|public\.qifan\.|huayuan\.)/.test(row.spec));
    assert.equal(legacy.length, 16);
    const verified = rows.filter(row => row.status === 'reference_verified')
      .map(row => [row.spec, row.verified_solids]).sort();
    assert.deepEqual(verified, [['people-mv-8k7-15-yjv22-3c.3x240', 21], ['public.qifan.yjlw03-110kv-800', 8]]);
    const newModels = rows.filter(row => row.spec.startsWith('people-mv-8k7-15-'));
    assert.equal(newModels.length, 44);
    assert.ok(newModels.filter(row => row.spec !== 'people-mv-8k7-15-yjv22-3c.3x240')
      .every(row => row.status !== 'reference_verified' && row.verified_solids === undefined));
    const low = rows.filter(row => row.spec.startsWith('lv-prysmian-') && row.cores === 1);
    assert.equal(low.length, 8);
    assert.ok(low.every(row => row.status === 'unverified' && row.verified_solids === undefined),
      'do not reuse independent STEP evidence produced by an older CAD manifest');

    const exemplar = app.studio.library.entry('public.qifan.yjlw03-110kv-800');
    const check = (change: (layer: typeof exemplar.payload.cable_type.cores[number]['layers'][number]) => void) => {
      const e = structuredClone(exemplar);
      const layer = e.payload.cable_type.cores.flatMap(core => core.layers).find(candidate => candidate.form === 'corrugated')!;
      change(layer);
      const lib = { entries: () => [e], seriesOfSpec: () => 'synthetic-coverage-case' } as unknown as Library;
      e.content_sha256 = 'f'.repeat(64);
      const [row] = cadCoverage(lib);
      assert.equal(row.verified_solids, undefined);
      return row;
    };
    assert.equal(check(() => {}).status, 'unverified');
    const withoutPitch = check(layer => { delete layer.corrugation_pitch; });
    assert.equal(withoutPitch.status, 'missing_inputs');
    assert.match(withoutPitch.reason ?? '', /轴向节距/);
    const excessiveDepth = check(layer => { layer.corrugation_depth = .03; });
    assert.equal(excessiveDepth.status, 'unsupported');
    assert.match(excessiveDepth.reason ?? '', /波纹参数超出/);
    assert.ok(rows.every(row => row.series && row.version === 1 && row.cores > 0 && row.u0_v > 0));
    assert.deepEqual(app.studio.store.list(), [], 'the index does not create an engineering project or run');
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});
