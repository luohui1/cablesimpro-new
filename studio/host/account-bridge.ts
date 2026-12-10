// Same-origin bridge for the existing Control Plane. No token or account state is stored here.
import type { IncomingMessage, ServerResponse } from 'node:http';

const ROOT = '/api/account';
const REQUEST_BYTES = 2 * 1024 * 1024;
const RESPONSE_BYTES = 8 * 1024 * 1024;
const DEADLINE_MS = 25_000;
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);
const READ = new Set(['/v1/me', '/v1/quota', '/v1/ledger', '/v1/tasks', '/v1/hpc/status', '/v1/hpc/catalog']);
const WRITE = new Set(['/v1/invitations/accept', '/v1/hpc/jobs']);
const TASK_ACTION = /^\/v1\/tasks\/[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\/(cancel|resume|resolve-ai-usage)$/i;
const UNAVAILABLE = '云端账号服务暂时不可用，请稍后重试。';

function parsedUrl(value: string): URL | null {
  if (!value || /[?#]/.test(value)) return null;
  try {
    const url = new URL(value);
    return !url.hostname || url.username || url.password || url.search || url.hash ? null : url;
  } catch { return null; }
}

function trustedUrl(value: string): URL | null {
  const url = parsedUrl(value);
  return url && (url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL.has(url.hostname))) ? url : null;
}

function config(env: NodeJS.ProcessEnv) {
  const issuer = trustedUrl(env.CABLESIM_OIDC_ISSUER?.trim() ?? '');
  const control = trustedUrl(env.CABLESIM_CONTROL_PLANE_URL?.trim() ?? '');
  const clientId = env.CABLESIM_OIDC_CLIENT_ID?.trim() ?? '';
  const audience = env.CABLESIM_OIDC_AUDIENCE?.trim() ?? '';
  const redirectValue = env.CABLESIM_OIDC_REDIRECT_URI?.trim() ?? '';
  const redirect = trustedUrl(redirectValue);
  const validRedirect = !redirectValue || Boolean(redirect && LOCAL.has(redirect.hostname) && redirect.pathname === '/auth/callback');
  const enabled = Boolean(issuer && control && clientId && audience && validRedirect);
  return {
    control,
    publicConfig: {
      enabled,
      issuer: issuer?.href.replace(/\/+$/, '') ?? '',
      client_id: clientId,
      audience,
      scope: env.CABLESIM_OIDC_SCOPE?.trim() || 'openid profile email offline_access',
      redirect_uri: validRedirect ? redirectValue : '',
      message: enabled ? '' : '云端账号服务尚未配置，或登录回调地址无效。请检查控制面地址、OIDC 客户端与本机回调地址。',
    },
  };
}

function json(response: ServerResponse, status: number, data: unknown, close = false): void {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff', ...(close ? { connection: 'close' } : {}),
  });
  response.end(JSON.stringify(data));
}

function sameOrigin(request: IncomingMessage): boolean {
  const host = request.headers.host;
  const url = host ? parsedUrl('http://' + host) : null;
  return Boolean(url && LOCAL.has(url.hostname) && url.host === host?.toLowerCase() && url.pathname === '/'
    && (!request.headers.origin || request.headers.origin === url.origin)
    && request.headers['sec-fetch-site'] !== 'cross-site');
}

/** Read an incoming body without destroying the socket before a 413/408 can be returned. */
function readRequest(request: IncomingMessage, signal: AbortSignal): Promise<{ body?: Buffer; status?: number }> {
  const declaredBytes = Number(request.headers['content-length'] ?? 0);
  if (declaredBytes > REQUEST_BYTES) return Promise.resolve({ status: 413 });
  if (signal.aborted) return Promise.resolve({ status: 408 });
  return new Promise(resolve => {
    const chunks: Buffer[] = [];
    let size = 0;
    const finish = (result: { body?: Buffer; status?: number }) => {
      request.off('data', data);
      request.off('end', end);
      request.off('error', error);
      request.off('aborted', error);
      signal.removeEventListener('abort', timeout);
      resolve(result);
    };
    const data = (chunk: Buffer) => {
      size += chunk.length;
      if (size > REQUEST_BYTES) {
        request.pause();
        finish({ status: 413 });
      } else chunks.push(chunk);
    };
    const end = () => finish({ body: Buffer.concat(chunks, size) });
    const error = () => finish({ status: 400 });
    const timeout = () => {
      request.pause();
      finish({ status: 408 });
    };
    request.on('data', data);
    request.once('end', end);
    request.once('error', error);
    request.once('aborted', error);
    signal.addEventListener('abort', timeout, { once: true });
  });
}

async function readResponse(response: Response): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > RESPONSE_BYTES) throw new Error('Control Plane response size exceeds the bridge limit');
      chunks.push(chunk.value);
    }
    return Buffer.concat(chunks, size);
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export function isAccountRequest(request: IncomingMessage): boolean {
  const path = (request.url ?? '').split('?', 1)[0];
  return path === ROOT || path.startsWith(ROOT + '/');
}

export async function accountBridge(request: IncomingMessage, response: ServerResponse, env = process.env): Promise<void> {
  if (!sameOrigin(request)) return json(response, 403, { detail: '拒绝来自其他站点的账号请求。' }, true);
  const raw = request.url ?? '';
  const separator = raw.indexOf('?');
  const path = (separator < 0 ? raw : raw.slice(0, separator)).slice(ROOT.length);
  const query = separator < 0 ? '' : raw.slice(separator);
  const method = request.method;
  const settings = config(env);
  if (method === 'GET' && path === '/config') return json(response, 200, settings.publicConfig);
  if (!(method === 'GET' && READ.has(path) || method === 'POST' && (WRITE.has(path) || TASK_ACTION.test(path)))) {
    return json(response, 404, { detail: '账号服务接口不存在。' });
  }
  if (!settings.publicConfig.enabled || !settings.control) return json(response, 503, { detail: settings.publicConfig.message });

  const auth = request.headers.authorization ?? '';
  if (auth.length > 16_384 || !/^Bearer [A-Za-z0-9._~+\/-]+=*$/i.test(auth)) {
    return json(response, 401, { detail: '需要有效的组织账号访问令牌。' });
  }
  const key = request.headers['idempotency-key'];
  if (path === '/v1/hpc/jobs' && (typeof key !== 'string' || !key.trim() || key.length > 160)) {
    return json(response, 422, { detail: '提交超算任务需要有效的 Idempotency-Key。' });
  }

  const deadline = AbortSignal.timeout(DEADLINE_MS);
  const read = method === 'POST' ? await readRequest(request, deadline) : {};
  if (read.status) {
    const detail = read.status === 413 ? '账号请求体超过 2 MiB 限制。' : read.status === 408 ? '账号请求读取超时。' : '无法读取账号请求。';
    return json(response, read.status, { detail }, true);
  }

  const headers = new Headers({ authorization: auth, accept: 'application/json' });
  for (const name of ['content-type', 'x-tenant-id', 'idempotency-key'] as const) {
    const value = request.headers[name];
    if (typeof value === 'string' && value) headers.set(name, value);
  }
  try {
    const upstream = await fetch(settings.control.href.replace(/\/+$/, '') + path + query, {
      method, headers, body: read.body?.length ? new Uint8Array(read.body) : undefined,
      redirect: 'manual', signal: deadline,
    });
    const contentType = upstream.headers.get('content-type') ?? '';
    const noContent = upstream.status === 204 || upstream.status === 205;
    // Do not pass redirects or serve upstream HTML/script under the local app's origin.
    if ((upstream.status >= 300 && upstream.status < 400) ||
        (!noContent && !/^application\/(?:json|[\w.+-]+\+json)(?:\s*;|$)/i.test(contentType))) {
      void upstream.body?.cancel().catch(() => {});
      return json(response, 502, { detail: UNAVAILABLE });
    }
    const body = await readResponse(upstream);
    const safeHeaders: Record<string, string> = {
      'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    };
    for (const name of ['content-type', 'www-authenticate', 'retry-after']) {
      const value = upstream.headers.get(name);
      if (value) safeHeaders[name] = value;
    }
    response.writeHead(upstream.status, safeHeaders);
    response.end(body);
  } catch {
    json(response, 502, { detail: UNAVAILABLE });
  }
}
