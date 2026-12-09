import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../host/server.ts';
import type { CadCoverageEntry } from '../shared/cad.ts';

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
    assert.equal(legacy.filter(row => row.status === 'reference_verified').length, 12);
    assert.equal(legacy.filter(row => row.status === 'missing_inputs').length, 3);
    const newModels = rows.filter(row => row.spec.startsWith('people-mv-8k7-15-'));
    assert.equal(newModels.length, 44);
    assert.ok(newModels.every(row => row.status !== 'reference_verified' && row.verified_solids === undefined));
    const low = rows.filter(row => row.spec.startsWith('lv-prysmian-') && row.cores === 1);
    assert.equal(low.length, 8);
    assert.deepEqual(low.filter(row => row.status === 'reference_verified').map(row => [row.spec, row.verified_solids]).sort(),
      [['lv-prysmian-yjlv.240', 3], ['lv-prysmian-yjv.240', 3]]);
    assert.ok(low.filter(row => !row.spec.endsWith('.240')).every(row => row.status === 'unverified' && row.verified_solids === undefined));
    assert.equal(rows.filter(row => row.status === 'reference_verified' && (legacy.includes(row) || low.includes(row))).length, 14);
    const rejected = legacy.filter(row => row.status === 'unsupported');
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].spec, 'public.qifan.yjlw03-110kv-800');
    assert.match(rejected[0].reason ?? '', /波纹/);
    assert.ok(rows.every(row => row.series && row.version === 1 && row.cores > 0 && row.u0_v > 0));
    assert.deepEqual(app.studio.store.list(), [], 'the index does not create an engineering project or run');
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});
