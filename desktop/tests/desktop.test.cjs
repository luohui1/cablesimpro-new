'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { cloudConfig, PRODUCTION, CALLBACK_PORTS } = require('../main/config.cjs');
const { createPolicy } = require('../main/security.cjs');
const { hostEnvironment, candidatePorts, HostProcess } = require('../main/backend.cjs');
const { redact } = require('../main/log.cjs');
const { ensureRuntime, readManifest, pruneOtherBuilds } = require('../main/runtime.cjs');

test('cloud config defaults to the registered production values and no secret', () => {
  const config = cloudConfig({});
  assert.equal(config.enabled, true);
  assert.equal(config.issuer, PRODUCTION.issuer);
  assert.equal(config.controlPlaneUrl, PRODUCTION.controlPlaneUrl);
  assert.deepEqual([...config.callbackPorts], [8100, 8040, 5173]);
  assert.deepEqual([...CALLBACK_PORTS], [8100, 8040, 5173]);
  assert.ok(!JSON.stringify(config).toLowerCase().includes('secret'));
});

test('cloud config refuses non-https and credentialed URLs instead of using them', () => {
  assert.equal(cloudConfig({ CABLESIM_OIDC_ISSUER: 'http://idp.example.com' }).enabled, false);
  assert.equal(cloudConfig({ CABLESIM_OIDC_ISSUER: 'https://user:pw@idp.example.com' }).enabled, false);
  assert.equal(cloudConfig({ CABLESIM_CONTROL_PLANE_URL: 'https://c.example.com/api?x=1' }).enabled, false);
  assert.equal(cloudConfig({ CABLESIM_OIDC_ISSUER: 'http://127.0.0.1:9000' }).enabled, true);
});

test('policy: navigation, pop-ups, downloads and permissions stay with the local workbench', () => {
  const policy = createPolicy('http://127.0.0.1:8200');
  assert.equal(policy.allowNavigation('http://127.0.0.1:8200/library'), true);
  assert.equal(policy.allowNavigation('http://127.0.0.1:8201/'), false);
  assert.equal(policy.allowNavigation('https://example.com/'), false);
  assert.equal(policy.allowNavigation('http://localhost:8200/'), false);
  assert.equal(policy.allowNavigation('file:///C:/Windows/win.ini'), false);
  assert.equal(policy.allowNavigation('javascript:alert(1)'), false);
  assert.equal(policy.allowWindowOpen('http://127.0.0.1:8200/api/projects/p/reports/r'), true);
  assert.equal(policy.allowWindowOpen('about:blank'), true);
  assert.equal(policy.allowWindowOpen('https://auth.38.244.14.138.sslip.io/login'), false);
  assert.equal(policy.allowDownload('blob:http://127.0.0.1:8200/3c0f'), true);
  assert.equal(policy.allowDownload('blob:https://evil.example/3c0f'), false);
  assert.equal(policy.allowPermission('clipboard-sanitized-write', 'http://127.0.0.1:8200/'), true);
  assert.equal(policy.allowPermission('media', 'http://127.0.0.1:8200/'), false);
  assert.equal(policy.allowPermission('clipboard-sanitized-write', 'https://example.com/'), false);
});

test('host environment: allow-list only, public account settings, no redirect URI, no secrets', () => {
  const runtime = { python: 'C:\\rt\\python\\python.exe' };
  const env = hostEnvironment({
    runtime, home: 'C:\\data', port: 8200, cloud: cloudConfig({}),
    source: { PATH: 'C:\\Windows', SystemRoot: 'C:\\Windows', NODE_OPTIONS: '--inspect', OPENAI_API_KEY: 'sk-x', DEEPSEEK_API_KEY: 'd', HTTPS_PROXY: 'http://127.0.0.1:7890',
      CABLESIM_OIDC_CLIENT_SECRET: 'must-not-pass', ELECTRON_RUN_AS_NODE: '1' },
  });
  assert.equal(env.CABLE_STUDIO_HOME, 'C:\\data');
  assert.equal(env.CABLE_STUDIO_PORT, '8200');
  assert.equal(env.CABLE_STUDIO_PYTHON, runtime.python);
  assert.equal(env.CABLE_STUDIO_SUPERVISED, 'stdin');
  assert.equal(env.CABLESIM_OIDC_CLIENT_ID, 'cablesim-workbench');
  assert.equal(env.CABLESIM_OIDC_REDIRECT_URI, undefined);
  assert.equal(env.NODE_OPTIONS, undefined);
  assert.equal(env.OPENAI_API_KEY, undefined);
  assert.equal(env.CABLESIM_OIDC_CLIENT_SECRET, undefined);
  assert.equal(env.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(env.DEEPSEEK_API_KEY, 'd');
  assert.equal(env.NODE_USE_ENV_PROXY, '1');
  assert.match(env.NO_PROXY, /127\.0\.0\.1/);
});

test('candidate ports skip busy ones and keep the preferred order', async () => {
  const busy = new Set([8200, 8202]);
  const ports = await candidatePorts([8200, 8201, 8202, 8203], async port => !busy.has(port));
  assert.deepEqual(ports, [8201, 8203]);
});

test('log redaction masks tokens, codes and bearer headers', () => {
  const text = redact('access_token=abcdefghijklmnop code: "zyxwvutsrqponm" Authorization: Bearer abc.def.ghi-12345 plain=value');
  assert.ok(!text.includes('abcdefghijklmnop') && !text.includes('zyxwvutsrqponm') && !text.includes('abc.def.ghi-12345'));
  assert.ok(text.includes('plain=value'));
});

test('runtime manifest must be complete and the program directory is per build', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-'));
  assert.throws(() => readManifest(dir), /清单/);
  const good = { format: 'cablesim.desktop-runtime/1', build_id: 'a'.repeat(64), archive: { name: 'studio-runtime.7z', sha256: 'b'.repeat(64), size: 1 }, unpacked_bytes: 1 };
  fs.writeFileSync(path.join(dir, 'runtime-manifest.json'), JSON.stringify(good));
  assert.equal(readManifest(dir).build_id, good.build_id);
  fs.writeFileSync(path.join(dir, 'runtime-manifest.json'), JSON.stringify({ ...good, build_id: 'x' }));
  assert.throws(() => readManifest(dir), /无效/);
});

test('runtime: a tampered archive is refused before anything is unpacked', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-'));
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.writeFileSync(path.join(dir, 'bin', '7za.exe'), 'x');
  fs.writeFileSync(path.join(dir, 'studio-runtime.7z'), 'not the real archive');
  fs.writeFileSync(path.join(dir, 'runtime-manifest.json'), JSON.stringify({
    format: 'cablesim.desktop-runtime/1', build_id: 'a'.repeat(64), archive: { name: 'studio-runtime.7z', sha256: 'b'.repeat(64), size: 20 }, unpacked_bytes: 1000,
  }));
  const programs = path.join(dir, 'programs');
  await assert.rejects(ensureRuntime({ resources: dir, programs }), /校验失败/);
  assert.deepEqual(fs.readdirSync(programs), []);
});

test('pruning removes only other build directories', () => {
  const programs = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-'));
  const manifest = { build_id: 'a'.repeat(64) };
  for (const name of ['a'.repeat(16), 'b'.repeat(16), 'c'.repeat(16) + '.partial', 'keep-me']) fs.mkdirSync(path.join(programs, name));
  pruneOtherBuilds(programs, manifest);
  assert.deepEqual(fs.readdirSync(programs).sort(), ['a'.repeat(16), 'keep-me']);
});

test('HostProcess reports an early exit with its output instead of hanging', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-'));
  const script = path.join(dir, 'fail.js');
  fs.writeFileSync(script, "console.error('Error: listen EADDRINUSE: address already in use');process.exit(1)");
  const lines = [];
  const host = new HostProcess({ runtime: { node: process.execPath, entry: script, root: dir, python: 'x' }, home: path.join(dir, 'home'), cloud: { enabled: false }, log: l => lines.push(l) });
  await assert.rejects(host.start({ ports: [18999], timeoutMs: 5000 }), error => error.portBusy === true && /EADDRINUSE/.test(error.tail));
  assert.ok(lines.some(l => l.includes('EADDRINUSE')));
});

test('HostProcess starts, is detected by /api/status home match, and stops when stdin closes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-'));
  const home = path.join(dir, 'home');
  const script = path.join(dir, 'fake-host.js');
  fs.writeFileSync(script, `
    const http = require('node:http');
    const server = http.createServer((q, r) => { r.setHeader('content-type','application/json'); r.end(JSON.stringify({ home: process.env.CABLE_STUDIO_HOME })); });
    server.listen(Number(process.env.CABLE_STUDIO_PORT), '127.0.0.1');
    process.stdin.on('end', () => server.close(() => process.exit(0))); process.stdin.resume();
  `);
  const host = new HostProcess({ runtime: { node: process.execPath, entry: script, root: dir, python: 'x' }, home, cloud: { enabled: false }, log: () => {} });
  const { url, port } = await host.start({ ports: [18998], timeoutMs: 10_000 });
  assert.equal(url, 'http://127.0.0.1:18998/');
  assert.equal(port, 18998);
  assert.equal(host.running, true);
  const pid = host.pid;
  await host.stop({ graceMs: 5000 });
  assert.throws(() => process.kill(pid, 0));
  await new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port }, () => reject(new Error('still serving'))).on('error', () => resolve()));
});
