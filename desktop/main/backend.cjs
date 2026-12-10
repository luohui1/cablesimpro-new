'use strict';
// Supervises the existing Studio host (`node studio/host/server.ts`) that the release package ships.
// The host is the bundled Node.js, never Electron's: better-sqlite3 is built for that exact ABI.
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { EventEmitter } = require('node:events');

const HOST = '127.0.0.1';
const PREFERRED_PORTS = Array.from({ length: 20 }, (_, i) => 8200 + i);
// The same allow-list scripts/release_node_runtime.py gives the packaged host: provider keys and a developer's
// NODE_OPTIONS never reach it.
const ALLOWED = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE',
  'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'USERNAME', 'USER',
  'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS']);
const CONNECTION = new Set(['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS']);
const MODEL = new Set(['DEEPSEEK_API_KEY', 'CABLE_STUDIO_MODEL_BASE_URL', 'CABLE_STUDIO_MODEL_ID', 'CABLE_STUDIO_MODEL_API_KEY',
  'CABLE_STUDIO_MODEL_THINKING', 'CABLE_STUDIO_USER']);

class HostError extends Error {
  constructor(message, { code = null, tail = '', busy = false } = {}) {
    super(message);
    this.exitCode = code;
    this.tail = tail;
    this.portBusy = busy;
  }
}

/** The exact environment of the host: allow-listed system variables, proxies, model settings and the public account settings. */
function hostEnvironment({ runtime, home, port, cloud, source = process.env }) {
  const env = {};
  const proxied = [];
  for (const [key, value] of Object.entries(source)) {
    const name = key.toUpperCase();
    if (ALLOWED.has(name) || CONNECTION.has(name) || MODEL.has(name)) env[key] = value;
    if (['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'].includes(name) && value) proxied.push(name);
  }
  Object.assign(env, {
    NODE_ENV: 'production',
    CABLE_STUDIO_HOME: home,
    CABLE_STUDIO_PORT: String(port),
    CABLE_STUDIO_PYTHON: runtime.python,
    CABLESIM_PLUGIN_PYTHON: runtime.python,
    CABLE_STUDIO_SUPERVISED: 'stdin',
    PIP_NO_INDEX: '1', PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1', PYTHONNOUSERSITE: '1',
    OMP_NUM_THREADS: '1', MKL_NUM_THREADS: '1', OPENBLAS_NUM_THREADS: '1',
    PI_TELEMETRY: '0',
  });
  if (cloud?.enabled) {
    // Public settings only; the redirect URI is chosen by the desktop shell at sign-in time.
    Object.assign(env, {
      CABLESIM_CONTROL_PLANE_URL: cloud.controlPlaneUrl, CABLESIM_OIDC_ISSUER: cloud.issuer,
      CABLESIM_OIDC_CLIENT_ID: cloud.clientId, CABLESIM_OIDC_AUDIENCE: cloud.audience, CABLESIM_OIDC_SCOPE: cloud.scope,
    });
  }
  if (proxied.length) {
    // Node reads proxy variables only when asked; keep loopback traffic direct.
    env.NODE_USE_ENV_PROXY = '1';
    const direct = ['127.0.0.1', 'localhost', '::1'];
    env.NO_PROXY = [...new Set([...(env.NO_PROXY || env.no_proxy || '').split(',').map(s => s.trim()).filter(Boolean), ...direct])].join(',');
  }
  return env;
}

function portFree(port) {
  return new Promise(resolve => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.listen({ port, host: HOST, exclusive: true }, () => probe.close(() => resolve(true)));
  });
}

/** Free ports to try, in order: the stable preferred range first (the page keeps its saved state per origin), then OS-assigned. */
async function candidatePorts(preferred = PREFERRED_PORTS, isFree = portFree) {
  const ports = [];
  for (const port of preferred) if (await isFree(port)) ports.push(port);
  return ports;
}

function osAssignedPort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen({ port: 0, host: HOST, exclusive: true }, () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
  });
}

function getStatus(port) {
  return new Promise((resolve, reject) => {
    const request = http.get({ host: HOST, port, path: '/api/status', timeout: 1500, agent: false }, response => {
      const chunks = [];
      response.on('data', chunk => { if (chunks.length < 64) chunks.push(chunk); });
      response.on('end', () => {
        try { resolve(response.statusCode === 200 ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null); } catch { resolve(null); }
      });
    });
    request.on('timeout', () => request.destroy(new Error('timeout')));
    request.on('error', reject);
  });
}

const sameDir = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

class HostProcess extends EventEmitter {
  #options; #child = null; #exited = null; #stopping = false; #tail = '';

  /** @param {{runtime:object, home:string, cloud:object, log:(line:string)=>void, source?:object}} options */
  constructor(options) {
    super();
    this.#options = options;
  }

  get tail() { return this.#tail; }
  get running() { return this.#child !== null && this.#exited === null; }
  get pid() { return this.#child?.pid ?? null; }

  #spawn(port) {
    const { runtime, home, cloud, log, source } = this.#options;
    fs.mkdirSync(home, { recursive: true });
    const child = spawn(runtime.node, ['--disable-warning=ExperimentalWarning', runtime.entry], {
      cwd: runtime.root, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      env: hostEnvironment({ runtime, home, port, cloud, source }),
    });
    this.#child = child;
    this.#exited = null;
    this.#tail = '';
    const take = chunk => {
      const text = chunk.toString('utf8');
      this.#tail = (this.#tail + text).slice(-6000);
      for (const line of text.split(/\r?\n/)) if (line.trim()) log('[host] ' + line);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.stdin.on('error', () => {});
    child.on('error', error => { this.#exited = { code: null, error }; this.emit('exit', this.#exited); });
    child.on('exit', code => {
      this.#exited = { code };
      if (!this.#stopping) this.emit('crash', { code, tail: this.#tail });
      this.emit('exit', this.#exited);
    });
    return child;
  }

  async #waitReady(port, timeoutMs) {
    const { home } = this.#options;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.#exited) {
        const tail = this.#tail;
        throw new HostError('Studio 宿主启动失败。' + (this.#exited.error ? this.#exited.error.message : ''),
          { code: this.#exited.code, tail, busy: /EADDRINUSE/.test(tail) });
      }
      try {
        const status = await getStatus(port);
        if (status && typeof status.home === 'string' && sameDir(status.home, home)) return `http://${HOST}:${port}/`;
      } catch { /* not listening yet */ }
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    throw new HostError('Studio 宿主没有在限定时间内就绪。', { tail: this.#tail });
  }

  /** Start on the first usable port; a port taken between the probe and the bind moves on to the next one. */
  async start({ timeoutMs = 90_000, ports } = {}) {
    const queue = ports ?? [...await candidatePorts(), await osAssignedPort()];
    let last;
    for (const port of queue) {
      this.#spawn(port);
      try {
        return { url: await this.#waitReady(port, timeoutMs), port };
      } catch (error) {
        last = error;
        await this.stop({ graceMs: 3000 });
        if (!(error instanceof HostError && error.portBusy)) break;
      }
    }
    throw last;
  }

  /** Closing stdin makes the host drain accepted operations and stop; only a stuck process is killed (its own tree only). */
  async stop({ graceMs = 45_000 } = {}) {
    const child = this.#child;
    if (!child) return;
    this.#stopping = true;
    try {
      if (this.#exited === null) {
        const gone = new Promise(resolve => child.once('exit', resolve));
        try { child.stdin.end(); } catch { /* already closed */ }
        let timer;
        const timeout = new Promise(resolve => { timer = setTimeout(() => resolve('timeout'), graceMs); });
        const outcome = await Promise.race([gone.then(() => 'exited'), timeout]);
        clearTimeout(timer);
        if (outcome === 'timeout' && this.#exited === null) {
          await new Promise(resolve => execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'),
            ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => resolve()));
          await Promise.race([gone, new Promise(resolve => setTimeout(resolve, 5000))]);
        }
      }
    } finally {
      this.#child = null;
      this.#stopping = false;
    }
  }
}

module.exports = { HostProcess, HostError, hostEnvironment, candidatePorts, portFree, getStatus, PREFERRED_PORTS };
