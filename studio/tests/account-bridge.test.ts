import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, get as httpGet, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../host/server.ts';

const start = async (server: Server) => {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
};

test('Studio reuses the real account API contract with a bounded, same-origin bridge', { timeout: 25_000 }, async () => {
  const requests: { target: string; method: string; token?: string; tenant?: string; idempotency?: string; body: string; cookie?: string }[] = [];
  const upstream = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const part of request) chunks.push(part);
    requests.push({
      target: request.url ?? '', method: request.method ?? '',
      token: request.headers.authorization, tenant: request.headers['x-tenant-id'] as string | undefined,
      idempotency: request.headers['idempotency-key'] as string | undefined,
      body: Buffer.concat(chunks).toString(), cookie: request.headers.cookie,
    });
    if (request.url?.endsWith('/quota')) {
      response.writeHead(302, { location: '/never-called', 'content-type': 'application/json' });
      return response.end('{}');
    }
    if (request.url?.endsWith('/ledger')) {
      response.writeHead(200, { 'content-type': 'text/html' });
      return response.end('<script>/* should not be served from Studio */</script>');
    }
    if (request.url?.endsWith('/hpc/catalog')) {
      response.writeHead(200, { 'content-type': 'application/json' });
      return response.end(Buffer.alloc(8 * 1024 * 1024 + 1, 32));
    }
    if (request.url?.endsWith('/hpc/status')) {
      response.writeHead(200, { 'content-type': 'application/json' });
      return response.end('{"status":"mock","configured":true,"connected":true}');
    }
    response.writeHead(202, { 'content-type': 'application/json', 'retry-after': '3', 'set-cookie': 'server-only=not-forwarded' });
    return response.end('{"ok":true}');
  });
  const controlOrigin = await start(upstream);
  const home = mkdtempSync(join(tmpdir(), 'studio-account-contract-'));
  const app = createApp({ home, runtime: null });
  const origin = await start(app.server);
  const env: Record<string, string | undefined> = {
    CABLESIM_CONTROL_PLANE_URL: controlOrigin + '/control/api/',
    CABLESIM_OIDC_ISSUER: 'https://identity.example.test/',
    CABLESIM_OIDC_CLIENT_ID: 'studio-public',
    CABLESIM_OIDC_AUDIENCE: 'studio',
    CABLESIM_OIDC_SCOPE: 'openid profile',
    CABLESIM_OIDC_REDIRECT_URI: origin + '/auth/callback',
    CABLESIM_OIDC_CLIENT_SECRET: 'must-not-leave-host',
  };
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(env)) { previous.set(key, process.env[key]); process.env[key] = value; }
  const get = (path: string, options?: RequestInit) => fetch(origin + '/api/account' + path, options);
  const headers = { authorization: 'Bearer test-token', 'x-tenant-id': 'org-a', cookie: 'local=never-forward' };

  try {
    const settings = await get('/config');
    assert.equal(settings.status, 200);
    assert.equal(settings.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await settings.json(), {
      enabled: true, issuer: 'https://identity.example.test', client_id: 'studio-public', audience: 'studio',
      scope: 'openid profile', redirect_uri: origin + '/auth/callback', message: '',
    });
    assert.equal((await get('/v1/me')).status, 401);
    assert.equal((await get('/v1/me', { headers: { ...headers, origin: 'https://outside.example.test' } })).status, 403);
    const wrongHostStatus = await new Promise<number | undefined>((resolve, reject) => {
      const request = httpGet(origin + '/api/account/v1/me', { headers: { ...headers, host: 'outside.example.test' } }, response => {
        response.resume();
        resolve(response.statusCode);
      });
      request.once('error', reject);
    });
    assert.equal(wrongHostStatus, 403);
    assert.equal((await get('/v1/admin/hpc/metrics', { headers })).status, 404);
    assert.equal((await get('/v1/hpc/check', { method: 'POST', headers })).status, 404);
    assert.equal((await get('/v1/%6de', { headers })).status, 404);
    assert.equal((await get('/v1/hpc/jobs', { method: 'POST', headers, body: '{}' })).status, 422);
    assert.equal(requests.length, 0);

    const status = await get('/v1/hpc/status', { headers });
    assert.deepEqual(await status.json(), { status: 'mock', configured: true, connected: true });
    assert.equal(requests[0].target, '/control/api/v1/hpc/status');
    assert.equal(requests[0].token, 'Bearer test-token');
    assert.equal(requests[0].tenant, 'org-a');
    assert.equal(requests[0].cookie, undefined);

    const tasks = await get('/v1/tasks?limit=6&state=queued', { headers });
    assert.equal(tasks.status, 202);
    assert.equal(tasks.headers.get('retry-after'), '3');
    assert.equal(tasks.headers.get('set-cookie'), null);
    assert.equal(requests[1].target, '/control/api/v1/tasks?limit=6&state=queued');

    const job = { plugin_id: 'fixture', capability: 'fixture', cases: [], timeout_s: 10 };
    const jobs = await get('/v1/hpc/jobs', {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json', 'idempotency-key': 'attempt-one' },
      body: JSON.stringify(job),
    });
    assert.equal(jobs.status, 202);
    assert.equal(requests[2].target, '/control/api/v1/hpc/jobs');
    assert.equal(requests[2].method, 'POST');
    assert.equal(requests[2].idempotency, 'attempt-one');
    assert.deepEqual(JSON.parse(requests[2].body), job);

    for (const action of ['/v1/invitations/accept', '/v1/tasks/90a0065a-551d-4463-bc88-9a79b7e5706a/cancel']) {
      assert.equal((await get(action, { method: 'POST', headers, body: '{}' })).status, 202);
    }
    const beforeOversize = requests.length;
    const huge = Buffer.alloc(2 * 1024 * 1024 + 1);
    assert.equal((await get('/v1/invitations/accept', { method: 'POST', headers, body: huge })).status, 413);
    assert.equal(requests.length, beforeOversize);

    for (const path of ['/v1/quota', '/v1/ledger', '/v1/hpc/catalog']) {
      const rejected = await get(path, { headers, redirect: 'manual' });
      assert.equal(rejected.status, 502);
      assert.equal(rejected.headers.get('location'), null);
      assert.ok((await rejected.json()).detail);
    }
    assert.ok(!requests.some(request => request.target.includes('never-called')));

    for (const [key, unsafe] of [
      ['CABLESIM_CONTROL_PLANE_URL', 'http://outside.example.test'],
      ['CABLESIM_OIDC_ISSUER', 'https://leaked:test@outside.example.test'],
      ['CABLESIM_OIDC_REDIRECT_URI', 'https://outside.example.test/auth/callback'],
    ] as const) {
      process.env[key] = unsafe;
      const disabled = await get('/config');
      const visible = await disabled.text();
      assert.equal(JSON.parse(visible).enabled, false);
      assert.ok(!visible.includes('leaked:test'));
      assert.equal((await get('/v1/me', { headers })).status, 503);
      process.env[key] = env[key];
    }
  } finally {
    for (const [key, value] of previous) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await app.close();
    upstream.closeAllConnections();
    await new Promise<void>(resolve => upstream.close(() => resolve()));
    rmSync(home, { recursive: true, force: true });
  }
});
