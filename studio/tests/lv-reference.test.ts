import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { LvReferenceProduct, LvReferenceRecord } from '../shared/lv-reference.ts';
import { createApp } from '../host/server.ts';

test('low-voltage manufacturer lookup: HTTP inputs, strict scope, durable archive, and downloadable evidence', async () => {
  const home = mkdtempSync(join(tmpdir(), 'cable-studio-lv-'));
  let app = createApp({ home, runtime: null });
  let base = '';
  async function start() {
    await new Promise<void>(done => app.server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  }
  async function op<T>(method: string, body: unknown = {}) {
    const response = await fetch(`${base}/api/ops/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() as T };
  }
  try {
    await start();
    const { status, data } = await op<LvReferenceProduct[]>('lv.reference.products');
    assert.equal(status, 200, JSON.stringify(data));
    assert.equal(data.length, 4);
    assert.equal(data.flatMap(entry => entry.configurations).length, 12);
    const product = data.find(item => item.manufacturer_part_number === 'P00023712-2')!;
    const conditions = product.configurations.find(item => item.conditions.installation === 'air')!.conditions;
    const wrong = await op('lv.reference.rating', { product_id: product.product_id, conditions: { ...conditions, ambient_c: 40 } });
    assert.equal(wrong.status, 422, JSON.stringify(wrong.data));
    assert.deepEqual((await op('lv.reference.list')).data, []);
    const saved = await op<LvReferenceRecord>('lv.reference.rating', { product_id: product.product_id, conditions });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    assert.equal(saved.data.result.ampacity_a, 298);
    await app.close();
    app = createApp({ home, runtime: null });
    await start();
    const list = await op<LvReferenceRecord[]>('lv.reference.list');
    assert.deepEqual(list.data, [saved.data]);
    const report = await op<{ filename: string; html: string }>('lv.reference.export', { id: saved.data.id });
    assert.equal(report.status, 200);
    assert.match(report.data.html, /298 A/);
    assert.match(report.data.html, /非热路直算/);
    assert.match(report.data.html, /P00023712-2/);
    assert.match(report.data.html, /nexans\.pe/);
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});
