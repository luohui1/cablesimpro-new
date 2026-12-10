'use strict';
// OIDC Authorization Code + PKCE (S256) for the desktop client, run entirely in the main process.
// The system browser is opened only by login(); the code comes back on a registered loopback callback;
// tokens never enter a URL, a log line, or the page (the page can ask for the current access token).
const crypto = require('node:crypto');
const http = require('node:http');
const { EventEmitter } = require('node:events');

const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 20_000;
const LOOPBACK_HOST = '127.0.0.1';

class AuthError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
  }
}

const b64url = bytes => Buffer.from(bytes).toString('base64url');

function createPkce(random = crypto.randomBytes) {
  const verifier = b64url(random(48));
  return {
    verifier,
    challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
    state: b64url(random(32)),
  };
}

function sameSecret(a, b) {
  const left = Buffer.from(String(a)), right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function sameOrigin(value, issuer) {
  const url = new URL(value);
  return url.origin === new URL(issuer).origin && !url.username && !url.password && !url.hash;
}

function page(response, status, title, detail, nonce) {
  const body = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>CableSimPro</title>
<style>body{font:16px system-ui,"Microsoft YaHei",sans-serif;display:grid;place-items:center;height:100vh;margin:0;color:#12283a}
main{max-width:30em;padding:2em;text-align:center}h1{font-size:1.25em}p{color:#4d6274}</style>
<main><h1>${title}</h1><p>${detail}</p></main>
<script nonce="${nonce}">history.replaceState(null,'','/auth/done')</script></html>`;
  response.writeHead(status, {
    'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
    'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'`,
    'x-content-type-options': 'nosniff', connection: 'close',
  });
  response.end(body);
}

class AuthService extends EventEmitter {
  #config; #fetch; #openExternal; #store; #now; #random;
  #session = null; #metadata = null; #attempt = null; #refreshing = null;

  /**
   * @param {object} options
   * @param {object} options.config     cloudConfig() result
   * @param {Function} options.fetch    fetch implementation (Electron net.fetch in the app)
   * @param {Function} options.openExternal  opens the authorization URL in the system browser
   * @param {{load():Promise<object|null>,save(v:object):Promise<void>,clear():Promise<void>}} options.store
   */
  constructor({ config, fetch, openExternal, store, now = Date.now, random = crypto.randomBytes }) {
    super();
    this.#config = config;
    this.#fetch = fetch;
    this.#openExternal = openExternal;
    this.#store = store;
    this.#now = now;
    this.#random = random;
  }

  get configId() {
    const c = this.#config;
    return crypto.createHash('sha256').update(JSON.stringify([c.issuer, c.clientId, c.audience])).digest('hex').slice(0, 16);
  }

  status() {
    return { configured: this.#config.enabled, signedIn: this.#session !== null, sessionId: this.#session?.sessionId ?? null };
  }

  #publish() { this.emit('change', this.status()); }

  /** Re-establish a previous sign-in from the encrypted refresh token; the access token is fetched lazily. */
  async restore() {
    if (!this.#config.enabled) return;
    let saved = null;
    try { saved = await this.#store.load(); } catch { saved = null; }
    if (saved && saved.configId === this.configId && typeof saved.refreshToken === 'string' && saved.refreshToken
        && typeof saved.sessionId === 'string' && saved.sessionId) {
      this.#session = { accessToken: null, expiresAt: 0, refreshToken: saved.refreshToken, sessionId: saved.sessionId };
      this.#publish();
    } else if (saved) {
      await this.#store.clear().catch(() => {});
    }
  }

  async #json(url, init) {
    const response = await this.#fetch(url, {
      ...init, redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const payload = await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, payload: payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {} };
  }

  async #discover() {
    if (this.#metadata) return this.#metadata;
    const issuer = this.#config.issuer;
    let result;
    try { result = await this.#json(issuer + '/.well-known/openid-configuration', { method: 'GET', headers: { accept: 'application/json' } }); }
    catch { throw new AuthError('OFFLINE', '无法连接登录服务，请检查网络后重试。本地工程和计算不受影响。'); }
    const { ok, payload } = result;
    if (!ok) throw new AuthError('DISCOVERY_FAILED', '登录服务暂时不可用，请稍后重试。');
    const returned = typeof payload.issuer === 'string' ? payload.issuer.replace(/\/+$/, '') : '';
    if (returned !== issuer) throw new AuthError('ISSUER_MISMATCH', '登录服务的发行方与配置不一致。');
    const endpoints = {};
    for (const key of ['authorization_endpoint', 'token_endpoint']) {
      const value = payload[key];
      let ok2 = false;
      try { ok2 = typeof value === 'string' && sameOrigin(value, issuer); } catch { /* invalid */ }
      if (!ok2) throw new AuthError('ENDPOINT_INVALID', '登录服务端点不属于已配置的身份提供方。');
      endpoints[key] = value;
    }
    this.#metadata = endpoints;
    return endpoints;
  }

  cancelLogin() {
    this.#attempt?.abort(new AuthError('CANCELLED', '已取消登录。'));
  }

  async #listen(attempt, handler) {
    for (const port of this.#config.callbackPorts) {
      const server = http.createServer(handler);
      const bound = await new Promise(resolve => {
        server.once('error', () => resolve(false));
        server.listen({ port, host: LOOPBACK_HOST, exclusive: true }, () => resolve(true));
      });
      if (bound) { attempt.server = server; return port; }
      server.close();
    }
    throw new AuthError('PORT_BUSY', `登录回调端口 ${this.#config.callbackPorts.join('、')} 都被其他程序占用，请关闭占用程序后重试。`);
  }

  async login() {
    if (!this.#config.enabled) throw new AuthError('NOT_CONFIGURED', '云端账号服务尚未配置。');
    this.cancelLogin();
    let abort;
    const aborted = new Promise((_, reject) => { abort = reject; });
    aborted.catch(() => {});
    const attempt = { server: null, cancelled: false, abort: reason => { attempt.cancelled = true; abort(reason); } };
    const cancelled = () => new AuthError('CANCELLED', '已取消登录。');
    this.#attempt = attempt;
    let timer;
    try {
      const metadata = await this.#discover();
      if (attempt.cancelled) throw cancelled();
      const pkce = createPkce(this.#random);
      let deliver;
      const callback = new Promise((resolve, reject) => { deliver = { resolve, reject }; });
      callback.catch(() => {});
      let settled = false;
      const handler = (request, response) => {
        const nonce = b64url(this.#random(16));
        let url;
        try { url = new URL(request.url, `http://${LOOPBACK_HOST}`); } catch { return page(response, 400, '请求无效', '', nonce); }
        const host = (request.headers.host || '').toLowerCase();
        if (request.method !== 'GET' || url.pathname !== this.#config.callbackPath || !/^127\.0\.0\.1:\d+$/.test(host)) {
          return page(response, 404, '没有这个页面', '', nonce);
        }
        const state = url.searchParams.get('state') || '';
        if (!sameSecret(state, pkce.state)) return page(response, 400, '登录请求已失效', '请回到 CableSimPro 重新点击“云端登录”。', nonce);
        if (settled) return page(response, 409, '登录已处理', '可以关闭此页面。', nonce);
        settled = true;
        const code = url.searchParams.get('code') || '';
        if (url.searchParams.get('error')) {
          page(response, 200, '登录未完成', '登录服务拒绝或取消了此次登录。可回到 CableSimPro 重试。', nonce);
          return deliver.reject(new AuthError('DENIED', '登录服务拒绝或取消了此次登录，请重试。'));
        }
        if (!code || code.length > 4096) {
          page(response, 400, '登录回调不完整', '请回到 CableSimPro 重试。', nonce);
          return deliver.reject(new AuthError('CALLBACK_INVALID', '登录回调不完整，请重新登录。'));
        }
        page(response, 200, '登录完成', '可以关闭此页面，回到 CableSimPro。', nonce);
        deliver.resolve(code);
      };
      const port = await this.#listen(attempt, handler);
      if (attempt.cancelled) throw cancelled();
      const redirectUri = `http://${LOOPBACK_HOST}:${port}${this.#config.callbackPath}`;
      const url = new URL(metadata.authorization_endpoint);
      url.searchParams.set('client_id', this.#config.clientId);
      url.searchParams.set('redirect_uri', redirectUri);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('scope', this.#config.scope);
      url.searchParams.set('state', pkce.state);
      url.searchParams.set('code_challenge', pkce.challenge);
      url.searchParams.set('code_challenge_method', 'S256');
      if (this.#config.audience) url.searchParams.set('audience', this.#config.audience);
      try { await this.#openExternal(url.toString()); }
      catch { throw new AuthError('BROWSER_FAILED', '无法打开系统浏览器。'); }
      const expired = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new AuthError('TIMEOUT', '登录超时，请重新点击“云端登录”。')), LOGIN_TIMEOUT_MS);
      });
      expired.catch(() => {});
      const code = await Promise.race([callback, aborted, expired]);
      const tokens = await this.#exchange(metadata, code, pkce.verifier, redirectUri);
      this.#session = { ...tokens, sessionId: b64url(this.#random(16)) };
      await this.#persist();
      this.#publish();
      return this.status();
    } finally {
      clearTimeout(timer);
      attempt.server?.close();
      attempt.server?.closeAllConnections?.();
      if (this.#attempt === attempt) this.#attempt = null;
    }
  }

  #tokenSet(payload, previous) {
    const access = payload.access_token;
    if (typeof access !== 'string' || !access) throw new AuthError('TOKEN_INVALID', '身份提供方没有返回 access_token。');
    const type = typeof payload.token_type === 'string' ? payload.token_type : 'Bearer';
    if (type.toLowerCase() !== 'bearer') throw new AuthError('TOKEN_INVALID', '身份提供方返回了不支持的令牌类型。');
    const lifetime = Number(payload.expires_in);
    return {
      accessToken: access,
      expiresAt: this.#now() + (Number.isFinite(lifetime) && lifetime > 0 ? lifetime : 3600) * 1000,
      refreshToken: typeof payload.refresh_token === 'string' && payload.refresh_token ? payload.refresh_token : previous?.refreshToken ?? null,
    };
  }

  async #exchange(metadata, code, verifier, redirectUri) {
    const body = new URLSearchParams({
      grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: this.#config.clientId, code_verifier: verifier,
    });
    let result;
    try {
      result = await this.#json(metadata.token_endpoint, {
        method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      });
    } catch { throw new AuthError('OFFLINE', '换取登录令牌时网络中断，请重试。'); }
    if (!result.ok) throw new AuthError('EXCHANGE_FAILED', 'OIDC 登录令牌交换失败，请重新登录。');
    return this.#tokenSet(result.payload);
  }

  async #persist() {
    const session = this.#session;
    if (!session?.refreshToken) { await this.#store.clear().catch(() => {}); return; }
    await this.#store.save({ configId: this.configId, refreshToken: session.refreshToken, sessionId: session.sessionId }).catch(() => {});
  }

  async #refresh(current) {
    const metadata = await this.#discover();
    const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: current.refreshToken, client_id: this.#config.clientId });
    const result = await this.#json(metadata.token_endpoint, {
      method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    });
    if (this.#session !== current) return null;
    if (!result.ok) {
      // A refused refresh token ends the session; a server fault or lost network keeps it for later.
      if (result.status >= 400 && result.status < 500) { await this.logout(); return null; }
      throw new AuthError('REFRESH_FAILED', '暂时无法刷新登录状态。');
    }
    const next = { ...this.#tokenSet(result.payload, current), sessionId: current.sessionId };
    this.#session = next;
    await this.#persist();
    return next;
  }

  /** The current access token for an account request, refreshed when it is about to expire; null if signed out. */
  async getAccessToken() {
    const current = this.#session;
    if (!current) return null;
    if (current.accessToken && current.expiresAt > this.#now() + 60_000) return current.accessToken;
    if (!current.refreshToken) { await this.logout(); return null; }
    this.#refreshing ??= this.#refresh(current)
      .then(next => next?.accessToken ?? null, () => null)
      .finally(() => { this.#refreshing = null; });
    return this.#refreshing;
  }

  /** Local sign-out. No browser is opened; the stored refresh token is deleted. */
  async logout() {
    this.cancelLogin();
    this.#session = null;
    await this.#store.clear().catch(() => {});
    this.#publish();
    return this.status();
  }
}

module.exports = { AuthService, AuthError, createPkce, LOGIN_TIMEOUT_MS };
