'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const net = require('node:net');
const test = require('node:test');
const { AuthService, AuthError, createPkce } = require('../main/auth.cjs');

const freePort = () => new Promise(resolve => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

// A minimal identity provider: discovery, an authorize record and a token endpoint that checks PKCE.
async function idp(overrides = {}) {
  const log = { authorize: null, tokens: [] };
  const state = { access: 0 };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const json = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (url.pathname === '/.well-known/openid-configuration') {
      const base = `http://127.0.0.1:${server.address().port}`;
      return json(200, { issuer: overrides.issuer ?? base, authorization_endpoint: overrides.authorization_endpoint ?? base + '/authorize', token_endpoint: base + '/token' });
    }
    if (url.pathname === '/token' && req.method === 'POST') {
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => {
        const form = new URLSearchParams(Buffer.concat(chunks).toString());
        log.tokens.push(Object.fromEntries(form));
        if (overrides.tokenStatus) return json(overrides.tokenStatus, { error: 'invalid_grant' });
        if (form.get('grant_type') === 'authorization_code') {
          const challenge = crypto.createHash('sha256').update(form.get('code_verifier') || '').digest('base64url');
          if (form.get('code') !== 'good-code' || challenge !== log.authorize?.get('code_challenge') || form.get('client_secret')) return json(400, { error: 'invalid_grant' });
          if (form.get('redirect_uri') !== log.authorize.get('redirect_uri')) return json(400, { error: 'invalid_grant' });
        }
        state.access += 1;
        json(200, { access_token: 'access-' + state.access, token_type: 'Bearer', expires_in: overrides.expiresIn ?? 3600, refresh_token: 'refresh-' + state.access });
      });
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, log, issuer: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

async function harness(options = {}) {
  const provider = await idp(options.provider);
  const ports = options.ports ?? [await freePort(), await freePort()];
  const saved = { value: null };
  const config = { enabled: true, issuer: provider.issuer, clientId: 'cablesim-workbench', audience: 'cablesim-workbench',
    scope: 'openid profile email offline_access', callbackPorts: ports, callbackPath: '/auth/callback' };
  const opened = [];
  let now = 1_000_000;
  const service = new AuthService({
    config, fetch, now: () => now,
    store: { load: async () => saved.value, save: async v => { saved.value = v; }, clear: async () => { saved.value = null; } },
    openExternal: async url => {
      opened.push(url);
      provider.log.authorize = new URL(url).searchParams;
      if (options.browser) await options.browser(new URL(url), provider);
      else setImmediate(() => deliver(new URL(url), { code: 'good-code' }));
    },
  });
  return { provider, service, config, opened, saved, advance: ms => { now += ms; }, ports };
}

async function deliver(authorizeUrl, extra, { state } = {}) {
  const callback = new URL(authorizeUrl.searchParams.get('redirect_uri'));
  callback.searchParams.set('state', state ?? authorizeUrl.searchParams.get('state'));
  for (const [k, v] of Object.entries(extra)) callback.searchParams.set(k, v);
  return fetch(callback, { redirect: 'manual' });
}

test('PKCE values: S256 challenge matches the verifier and values are random', () => {
  const a = createPkce(), b = createPkce();
  assert.equal(a.challenge, crypto.createHash('sha256').update(a.verifier).digest('base64url'));
  assert.match(a.verifier, /^[A-Za-z0-9_-]{43,128}$/);
  assert.notEqual(a.state, b.state);
});

test('login: authorization request carries PKCE S256, a registered loopback redirect and no secret', async () => {
  const h = await harness();
  try {
    const status = await h.service.login();
    assert.equal(h.opened.length, 1);
    const url = new URL(h.opened[0]);
    const q = url.searchParams;
    assert.equal(url.origin + url.pathname, h.provider.issuer + '/authorize');
    assert.equal(q.get('response_type'), 'code');
    assert.equal(q.get('code_challenge_method'), 'S256');
    assert.equal(q.get('client_id'), 'cablesim-workbench');
    assert.equal(q.get('audience'), 'cablesim-workbench');
    assert.equal(q.get('redirect_uri'), `http://127.0.0.1:${h.ports[0]}/auth/callback`);
    assert.ok(q.get('state').length >= 32);
    assert.equal(status.signedIn, true);
    assert.equal(await h.service.getAccessToken(), 'access-1');
    assert.ok(!h.provider.log.tokens[0].client_secret);
    assert.ok(!h.opened[0].includes('access-1'), 'no token in a URL');
  } finally { h.provider.close(); }
});

test('login: a callback with a wrong state is rejected and does not end the attempt', async () => {
  const h = await harness({
    browser: async (url) => {
      setImmediate(async () => {
        const bad = await deliver(url, { code: 'evil-code' }, { state: 'forged' });
        assert.equal(bad.status, 400);
        await deliver(url, { code: 'good-code' });
      });
    },
  });
  try {
    await h.service.login();
    assert.equal(h.provider.log.tokens.length, 1);
    assert.equal(h.provider.log.tokens[0].code, 'good-code');
  } finally { h.provider.close(); }
});

test('login: provider error and missing code fail without a token request', async () => {
  for (const extra of [{ error: 'access_denied' }, {}]) {
    const h = await harness({ browser: async url => { setImmediate(() => deliver(url, extra)); } });
    try {
      await assert.rejects(h.service.login(), error => error instanceof AuthError);
      assert.equal(h.provider.log.tokens.length, 0);
      assert.equal(h.service.status().signedIn, false);
    } finally { h.provider.close(); }
  }
});

test('login: callback listener binds 127.0.0.1 only and falls back to the next registered port', async () => {
  const taken = await freePort();
  const blocker = net.createServer().listen(taken, '127.0.0.1');
  await new Promise(resolve => blocker.once('listening', resolve));
  const next = await freePort();
  const h = await harness({ ports: [taken, next] });
  try {
    await h.service.login();
    assert.equal(new URL(new URL(h.opened[0]).searchParams.get('redirect_uri')).port, String(next));
  } finally { blocker.close(); h.provider.close(); }
});

test('login: all callback ports busy reports a clear error and opens no browser', async () => {
  const taken = await freePort();
  const blocker = net.createServer().listen(taken, '127.0.0.1');
  await new Promise(resolve => blocker.once('listening', resolve));
  const h = await harness({ ports: [taken] });
  try {
    await assert.rejects(h.service.login(), error => error.code === 'PORT_BUSY');
    assert.equal(h.opened.length, 0);
  } finally { blocker.close(); h.provider.close(); }
});

test('login: cancel ends the attempt and frees the callback port', async () => {
  let release;
  const h = await harness({ browser: async () => { release = true; } });
  try {
    const pending = h.service.login();
    pending.catch(() => {});
    while (!release) await new Promise(resolve => setTimeout(resolve, 10));
    h.service.cancelLogin();
    await assert.rejects(pending, error => error.code === 'CANCELLED');
    const probe = net.createServer();
    await new Promise((resolve, reject) => probe.once('error', reject).listen(h.ports[0], '127.0.0.1', resolve));
    probe.close();
  } finally { h.provider.close(); }
});

test('discovery: an endpoint outside the issuer origin or a different issuer is refused', async () => {
  for (const provider of [{ authorization_endpoint: 'https://evil.example/authorize' }, { issuer: 'https://other.example' }]) {
    const h = await harness({ provider });
    try {
      await assert.rejects(h.service.login(), error => error instanceof AuthError);
      assert.equal(h.opened.length, 0);
    } finally { h.provider.close(); }
  }
});

test('offline identity provider: clear message, local state unaffected', async () => {
  const h = await harness();
  h.provider.close();
  await assert.rejects(h.service.login(), error => error.code === 'OFFLINE');
  assert.equal(h.service.status().signedIn, false);
});

test('tokens refresh before expiry, concurrent requests share one refresh, the refresh token is stored encrypted-side only', async () => {
  const h = await harness({ provider: { expiresIn: 120 } });
  try {
    await h.service.login();
    assert.deepEqual(Object.keys(h.saved.value).sort(), ['configId', 'refreshToken', 'sessionId']);
    h.advance(90_000);
    const [a, b] = await Promise.all([h.service.getAccessToken(), h.service.getAccessToken()]);
    assert.equal(a, b);
    assert.equal(a, 'access-2');
    assert.equal(h.provider.log.tokens.filter(t => t.grant_type === 'refresh_token').length, 1);
    assert.equal(h.saved.value.refreshToken, 'refresh-2');
  } finally { h.provider.close(); }
});

test('a refused refresh token signs out; a restored session needs no browser', async () => {
  const h = await harness({ provider: { expiresIn: 120 } });
  try {
    await h.service.login();
    const sessionId = h.service.status().sessionId;
    const restored = new AuthService({
      config: h.config, fetch, store: { load: async () => h.saved.value, save: async () => {}, clear: async () => {} }, openExternal: async () => { throw new Error('no browser'); },
    });
    await restored.restore();
    assert.deepEqual(restored.status(), { configured: true, signedIn: true, sessionId });
    assert.equal(await restored.getAccessToken(), 'access-2');
    h.provider.close();
    const h2 = await harness({ provider: { tokenStatus: 400 } });
    const dead = new AuthService({
      config: h2.config, fetch, store: { load: async () => ({ configId: new AuthService({ config: h2.config, fetch, store: {}, openExternal: () => {} }).configId, refreshToken: 'old', sessionId: 's' }), save: async () => {}, clear: async () => {} },
      openExternal: async () => {},
    });
    await dead.restore();
    assert.equal(dead.status().signedIn, true);
    assert.equal(await dead.getAccessToken(), null);
    assert.equal(dead.status().signedIn, false);
    h2.provider.close();
  } finally { /* provider already closed */ }
});

test('logout clears memory and storage and opens no browser', async () => {
  const h = await harness();
  try {
    await h.service.login();
    const before = h.opened.length;
    const status = await h.service.logout();
    assert.equal(status.signedIn, false);
    assert.equal(h.saved.value, null);
    assert.equal(await h.service.getAccessToken(), null);
    assert.equal(h.opened.length, before);
  } finally { h.provider.close(); }
});
