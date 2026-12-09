import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fauxAssistantMessage, fauxText, fauxToolCall } from '@earendil-works/pi-ai';
import type { ProductCad } from '../shared/cad.ts';
import { createApp, type App } from '../host/server.ts';
import { scriptedModel, steps } from './support.ts';

test('native CAD snapshot is read exactly through the API and archived Agent card after restart', { timeout: 120_000 }, async t => {
  if (spawnSync(process.env.CABLE_STUDIO_PYTHON || 'python', ['-c', 'import cadquery'], { timeout: 15_000 }).status !== 0) {
    return t.skip('Native CadQuery test requires the independently installed CAD plugin dependencies.');
  }
  const home = mkdtempSync(join(tmpdir(), 'cable-cad-archive-test-'));
  const { runtime, faux } = await scriptedModel();
  let app: App | undefined;
  let base = '';
  let nativeCalls = 0;
  const start = async (block = false) => {
    const current = createApp({ home, runtime });
    app = current;
    const call = current.studio.core.call.bind(current.studio.core);
    current.studio.core.call = <T>(method: string, params?: Record<string, unknown>) => {
      if (method === 'product.geometry') {
        nativeCalls++;
        if (block) throw new Error('CAD worker is disabled to prove reads and archived reuse never regenerate.');
      }
      return call<T>(method, params);
    };
    await new Promise<void>(done => current.server.listen(0, '127.0.0.1', done));
    const address = current.server.address();
    assert.ok(address && typeof address !== 'string');
    base = 'http://127.0.0.1:' + address.port;
    return current;
  };
  const spec = 'huayuan.yjv22-15kv-240', other = 'huayuan.yjv22-15kv-300', version = 1;
  const route = `/api/cad-products/${spec}/${version}`;
  const request = async <T = any>(path: string, status = 200, body?: unknown): Promise<T> => {
    const response = await fetch(base + path, body === undefined ? {} : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result).slice(0, 700));
    return result as T;
  };
  try {
    const first = await start();
    assert.equal((await request(route, 404)).error.code, 'SPEC_UNKNOWN');
    assert.ok(!first.studio.library.setting('seeded'), 'a read must not even seed an empty host');
    await request('/api/library');
    assert.equal((await request(route, 404)).error.code, 'CAD_ARTIFACT_NOT_FOUND');
    assert.equal(existsSync(join(home, 'cad-products')), false);
    assert.equal(nativeCalls, 0);
    for (const invalid of ['/api/cad-products/bad%2Fid/1', `/api/cad-products/${spec}/01`, route + '?artifact=',
      route + '?artifact=' + 'a'.repeat(64) + '&artifact=' + 'a'.repeat(64)]) {
      assert.equal((await request(invalid, 400)).error.code, 'CAD_SELECTION_INVALID');
    }
    const [result, same] = await Promise.all([
      request<ProductCad>('/api/ops/library.geometry', 200, { spec, version }),
      request<ProductCad>('/api/ops/library.geometry', 200, { spec, version }),
    ]);
    assert.equal(nativeCalls, 1);
    assert.deepEqual(result, same);
    const artifact = result.artifact_sha256;
    assert.match(artifact, /^[a-f0-9]{64}$/);
    assert.ok(result.model.step_text.startsWith('ISO-10303-21;'));
    const exact = route + '?artifact=' + artifact;
    const wrongDigest = route + '?artifact=' + 'a'.repeat(64);
    assert.equal((await request(wrongDigest, 404)).error.code, 'CAD_ARTIFACT_NOT_FOUND');
    assert.equal((await request(`/api/cad-products/${other}/1?artifact=${artifact}`, 404)).error.code, 'CAD_ARTIFACT_NOT_FOUND');
    assert.deepEqual(await request(exact), result);

    const buildGeometryCard = async (host: App) => {
      faux.setResponses([
        fauxAssistantMessage([fauxToolCall('build_geometry', { spec, version })], { stopReason: 'toolUse' }),
        fauxAssistantMessage([fauxText('已定位原工件。')]),
      ]);
      const { session } = await request<{ session: string }>('/api/chat/messages', 200, { text: '打开生成过的模型' });
      await host.agent.idle(session);
      return session;
    };
    const checkCard = async (session: string) => {
      const view = await request<Parameters<typeof steps>[0]>('/api/chat/sessions/' + session);
      const card = steps(view).find(step => step.card?.kind === 'model3d')?.card;
      assert.ok(card?.kind === 'model3d');
      assert.equal(card.artifact_sha256, artifact);
      assert.match(card.href, new RegExp('cad=true&artifact=' + artifact + '$'));
    };
    const archivedSession = await buildGeometryCard(first);
    await checkCard(archivedSession);
    await first.close();
    app = undefined;
    const restarted = await start(true);
    await checkCard(archivedSession);
    assert.deepEqual(await request(route), result);
    assert.deepEqual(await request(exact), result);
    assert.deepEqual(await request('/api/ops/library.geometry', 200, { spec, version }), result);
    await checkCard(await buildGeometryCard(restarted));
    assert.equal(nativeCalls, 1);

    const filename = join(home, 'cad-products', createHash('sha256').update(spec).digest('hex'), '1', artifact + '.cad');
    const original = readFileSync(filename);
    appendFileSync(filename, ' ');
    assert.equal((await request(exact, 409)).error.code, 'CAD_ARTIFACT_INVALID');
    assert.equal((await request('/api/ops/library.geometry', 409, { spec, version })).error.code, 'CAD_ARTIFACT_INVALID');
    assert.equal(nativeCalls, 1, 'never silently regenerate a corrupt historical snapshot');
    writeFileSync(filename, original);
    assert.deepEqual(await request(exact), result);
  } finally {
    await app?.close();
    rmSync(home, { recursive: true, force: true });
  }
});
