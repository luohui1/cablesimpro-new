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
    assert.equal(rows.length, 16);
    assert.equal(new Set(rows.map(row => row.spec)).size, 16);
    assert.equal(rows.filter(row => row.status === 'reference_verified').length, 12);
    assert.equal(rows.filter(row => row.status === 'missing_inputs').length, 3);
    const rejected = rows.filter(row => row.status === 'unsupported');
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
