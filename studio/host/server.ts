// Local host of Cable Studio: serves the workbench, exposes the operation layer over HTTP
// and runs the agent. It listens on 127.0.0.1 only.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ChatAttachment, DeliveryIndexEntry, StudioEvent } from '../shared/types.ts';
import { accountBridge, isAccountRequest } from './account-bridge.ts';
import { AgentService, type ModelConfig } from './agent.ts';
import { parseProjectScope } from './agent-scope.ts';
import { cadCoverage } from './cad-coverage.ts';
import { designCadExamples } from './cad-examples.ts';
import { ARCHIVE_FILENAME, deliveryArchive } from './delivery-archive.ts';
import { ductGridPreview } from './duct-grid.ts';
import { Core, StudioError } from './core.ts';
import { Library } from './library.ts';
import { Studio } from './operations.ts';
import { saveUpload } from './products.ts';
import { ProductCadStore, validateCadSelection } from './product-cad-store.ts';
import { inputsDigest, Store } from './store.ts';
import { specificationFile, specificationReports } from './specification.ts';
import { readValidationEvidence } from './validation-evidence.ts';
import { acquireWorkspaceLock, type WorkspaceLock } from './workspace-lock.ts';

const STUDIO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(STUDIO, '..');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon',
};

export interface App { studio: Studio; agent: AgentService; server: Server; close(): Promise<void> }
interface AppOptions { home?: string; runtime?: ModelConfig | null; dist?: string }

async function bytes(request: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new StudioError({ code: 'REQUEST_TOO_LARGE', message: `内容超过 ${Math.round(limit / 1_000_000)} MB 的上限。` }, 413);
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

async function body(request: IncomingMessage): Promise<any> {
  const data = await bytes(request, 2_000_000);
  if (!data.length) return {};
  try {
    return JSON.parse(data.toString('utf-8'));
  } catch {
    throw new StudioError({ code: 'REQUEST_INVALID', message: '请求不是有效的 JSON。' }, 400);
  }
}

function send(response: ServerResponse, status: number, value: unknown): void {
  const text = JSON.stringify(value);
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(text);
}

export function createApp(options: AppOptions = {}): App {
  const lock = acquireWorkspaceLock(options.home ?? process.env.CABLE_STUDIO_HOME ?? join(REPO, '.data', 'studio'));
  try {
    return createLockedApp(options, lock);
  } catch (error) {
    lock.release();
    throw error;
  }
}

function createLockedApp(options: AppOptions, lock: WorkspaceLock): App {
  const core = new Core(REPO);
  const store = new Store(lock.home);
  const library = new Library(store.home);
  let studio: Studio;
  let cadStore: ProductCadStore;
  let agent: AgentService;
  try {
    studio = new Studio(core, store, library);
    cadStore = new ProductCadStore(store.home);
    agent = new AgentService(studio, options.runtime);
  } catch (error) {
    library.close();
    throw error;
  }
  const dist = options.dist ?? join(STUDIO, 'dist');
  const requests = new Set<Promise<void>>();
  let stopping = false;
  let closing: Promise<void> | undefined;

  async function api(request: IncomingMessage, response: ServerResponse, path: string[]): Promise<void> {
    const method = request.method ?? 'GET';
    if (method === 'POST') {
      // A page from another origin must not be able to drive the local workbench.
      const origin = request.headers.origin;
      if (origin && new URL(origin).host !== request.headers.host) {
        throw new StudioError({ code: 'ORIGIN_REFUSED', message: '拒绝来自其他站点的请求。' }, 403);
      }
    }
    const [head, id, section, item, action] = path;
    if (method === 'GET' && head === 'status') return send(response, 200, { agent: agent.status(), home: store.home, user: studio.user });
    if (method === 'GET' && head === 'validation-evidence' && !id) return send(response, 200, readValidationEvidence(REPO));
    if (method === 'GET' && head === 'specifications' && id) {
      const snapshot = section === 'snapshot';
      if (section && !snapshot) throw new StudioError({ code: 'NOT_FOUND', message: '没有这个文件。' }, 404);
      const file = specificationFile(store.home, id, snapshot);
      const inline = !snapshot && new URL(request.url ?? '/', 'http://local').searchParams.get('preview') === '1';
      response.writeHead(200, { 'content-type': snapshot ? 'application/json; charset=utf-8' : 'application/pdf', 'cache-control': 'no-store',
        'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${id}.${snapshot ? 'json' : 'pdf'}"` });
      response.end(readFileSync(file));
      return;
    }
    if (method === 'POST' && head === 'uploads') {
      // A structure table or an inquiry file: the bytes as they are, the name in the query.
      const name = new URL(request.url ?? '/', 'http://local').searchParams.get('name') ?? '';
      return send(response, 200, saveUpload(store.home, name, await bytes(request, 25_000_000)));
    }
    if (method === 'GET' && head === 'events') {
      response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive' });
      response.write(': connected\n\n');
      const forward = (event: StudioEvent) => response.write(`data: ${JSON.stringify(event)}\n\n`);
      const beat = setInterval(() => response.write(': beat\n\n'), 25_000);
      studio.events.on('event', forward);
      request.on('close', () => { clearInterval(beat); studio.events.off('event', forward); });
      return;
    }
    if (method === 'GET' && head === 'run-index' && !id) {
      const rows = store.list().flatMap(project => {
        const current = inputsDigest(store.parts(project.id));
        return store.runs(project.id).map(run => ({ ...run, project: { id: project.id, name: project.name }, current: run.inputs_sha256 === current }));
      }).sort((a, b) => b.created.localeCompare(a.created));
      return send(response, 200, rows);
    }
    if (method === 'POST' && head === 'deliveries' && id === 'archive' && !section) {
      const archive = deliveryArchive(store, await body(request));
      response.writeHead(200, { 'content-type': 'application/zip', 'content-length': archive.byteLength,
        'content-disposition': `attachment; filename="${ARCHIVE_FILENAME}"`, 'cache-control': 'no-store' });
      response.end(archive);
      return;
    }
    if (method === 'GET' && head === 'delivery-index' && !id) {
      const calculations = store.list().flatMap(project => store.runs(project.id).flatMap((run): DeliveryIndexEntry[] =>
        run.report ? [{ kind: 'calculation', title: run.title, created: run.created, project: { id: project.id, name: project.name },
          run: run.id, sequence: run.sequence, run_status: run.status, url: `/api/projects/${project.id}/reports/${run.id}` }] : []));
      const specifications = specificationReports(store.home).map((report): DeliveryIndexEntry =>
        ({ kind: 'specification', report, series: library.seriesOfSpec(report.spec) }));
      const created = (entry: DeliveryIndexEntry) => entry.kind === 'calculation' ? entry.created : entry.report.created;
      return send(response, 200, [...calculations, ...specifications].sort((a, b) => created(b).localeCompare(created(a))));
    }
    if (method === 'GET' && head === 'projects' && !id) return send(response, 200, await studio.invoke('project.list', {}, { by: 'human' }));
    if (method === 'GET' && head === 'cad-products' && id && section && !item) {
      let spec: string;
      try { spec = decodeURIComponent(id); }
      catch { throw new StudioError({ code: 'CAD_SELECTION_INVALID', message: 'CAD 规格标识编码无效。' }, 400); }
      const version = /^[1-9][0-9]{0,14}$/.test(section) ? Number(section) : NaN;
      const values = new URL(request.url ?? '/', 'http://local').searchParams.getAll('artifact');
      if (values.length > 1) throw new StudioError({ code: 'CAD_SELECTION_INVALID', message: '只能指定一个 CAD 工件 SHA-256。' }, 400);
      const artifact = values[0];
      validateCadSelection(spec, version, artifact);
      // Do not seed or invoke Core on this route, including a cache miss after host restart.
      const saved = cadStore.read(library.specView(spec, version), artifact);
      if (!saved) throw new StudioError({ code: 'CAD_ARTIFACT_NOT_FOUND', message: '此规格版本没有对应的已生成 CAD 工件。' }, 404);
      return send(response, 200, saved);
    }
    if (method === 'GET' && head === 'cad-coverage' && !id) {
      await studio.ready();
      return send(response, 200, cadCoverage(library));
    }
    if (method === 'GET' && head === 'cad-examples' && !id) return send(response, 200, designCadExamples());
    if (method === 'GET' && head === 'library') return send(response, 200, await studio.invoke('library.list', {}, { by: 'human' }));
    if (method === 'GET' && head === 'methods') return send(response, 200, await studio.invoke('methods.list', {}, { by: 'human' }));
    if (method === 'POST' && head === 'ops' && id) return send(response, 200, await studio.invoke(id, await body(request), { by: 'human' }));
    if (method === 'POST' && head === 'proposals' && id && section === 'decision') {
      const decision = await body(request);
      return send(response, 200, agent.decide(id, decision.accept === true, typeof decision.note === 'string' ? decision.note : undefined, typeof decision.session === 'string' ? decision.session : undefined));
    }
    if (head === 'projects' && id) {
      if (method === 'POST' && section === 'duct-grid-preview' && !item) {
        const input = await body(request);
        return send(response, 200, ductGridPreview(store.parts(id).cable, input));
      }
      if (method === 'GET' && !section) return send(response, 200, await studio.view(id));
      if (method === 'GET' && section === 'runs' && item) return send(response, 200, store.run(id, item));
      if (method === 'GET' && section === 'reports' && item) {
        const html = store.report(id, item);
        if (html === null) throw new StudioError({ code: 'REPORT_UNKNOWN', message: '这条记录还没有导出计算书。' }, 404);
        const download = new URL(request.url ?? '/', 'http://local').searchParams.has('download');
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
          ...(download ? { 'content-disposition': `attachment; filename="calculation-${item}.html"` } : {}) });
        response.end(html);
        return;
      }
    }
    if (head === 'chat') {
      // Conversations with the agent: the list, one conversation, a message (which starts one or steers a busy agent), a stop.
      if (method === 'GET' && id === 'sessions' && !section) return send(response, 200, await agent.list());
      if (method === 'GET' && id === 'sessions' && section) return send(response, 200, await agent.view(section));
      if (method === 'POST' && id === 'messages') {
        const message = await body(request);
        const attachments: ChatAttachment[] = Array.isArray(message.attachments) ? message.attachments : [];
        if (attachments.some(item_ => typeof item_?.file !== 'string' || !/^u-[0-9a-f]{8}$/.test(String(item_?.upload)))) {
          throw new StudioError({ code: 'INPUT_INVALID', message: '附件不对：需要文件名和上传标识。', path: '/attachments' });
        }
        if ((typeof message.text !== 'string' || !message.text.trim()) && !attachments.length) {
          throw new StudioError({ code: 'INPUT_INVALID', message: '请写下要交办的事。', path: '/text' });
        }
        if (message.session !== undefined && typeof message.session !== 'string') throw new StudioError({ code: 'INPUT_INVALID', message: '对话标识不对。', path: '/session' });
        return send(response, 200, await agent.send(message.session, typeof message.text === 'string' ? message.text : '', attachments, parseProjectScope(message.scope)));
      }
      if (method === 'POST' && id === 'sessions' && section && item === 'stop') { await agent.stop(section); return send(response, 200, { stopped: true }); }
    }
    void action;
    throw new StudioError({ code: 'NOT_FOUND', message: '没有这个接口。' }, 404);
  }

  function asset(response: ServerResponse, pathname: string): void {
    const relative = normalize(decodeURIComponent(pathname)).replace(/^[\\/]+/, '');
    let file = join(dist, relative);
    if (!file.startsWith(dist) || !existsSync(file) || !statSync(file).isFile()) file = join(dist, 'index.html');
    if (!existsSync(file)) {
      response.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('界面尚未构建：在 studio 目录运行 npm run build。');
      return;
    }
    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': file.endsWith('index.html') ? 'no-store' : 'public, max-age=31536000, immutable' });
    response.end(readFileSync(file));
  }

  const server = createServer((request, response) => {
    if (stopping) return send(response, 503, { error: { code: 'HOST_STOPPING', message: 'Studio 正在停止，请稍后重新启动。' } });
    const account = isAccountRequest(request);
    let pathname: string;
    try { pathname = new URL(request.url ?? '/', 'http://local').pathname; }
    catch { return send(response, 400, { error: { code: 'REQUEST_INVALID', message: '无效的请求地址。' } }); }
    if (!account && !pathname.startsWith('/api/')) return asset(response, pathname);
    const task = (account ? accountBridge(request, response) : api(request, response, pathname.slice(5).split('/').filter(Boolean))).catch(error => {
      if (response.headersSent) { response.end(); return; }
      if (error instanceof StudioError) return send(response, error.status, { error: error.issue() });
      console.error(error);
      send(response, 500, { error: { code: 'INTERNAL', message: error instanceof Error ? error.message : String(error) } });
    });
    requests.add(task);
    void task.then(() => requests.delete(task), () => requests.delete(task));
  });

  return {
    studio, agent, server,
    close: () => closing ??= (async () => {
      stopping = true;
      const stopped = new Promise<void>(done => server.close(() => done()));
      server.closeAllConnections();
      // An HTTP disconnect does not cancel an operation or a product batch. Keep ownership
      // until their final records are written so maintenance sees a genuinely stopped home.
      await Promise.allSettled([...requests]);
      await agent.close();
      await studio.idle();
      await core.stop();
      library.close();
      await stopped;
      lock.release();
    })(),
  };
}

if (import.meta.main) {
  const port = Number(process.env.CABLE_STUDIO_PORT ?? 8200);
  const app = createApp();
  app.server.listen(port, '127.0.0.1', () => {
    const status = app.agent.status();
    console.log(`Cable Studio  http://127.0.0.1:${port}/`);
    console.log(`工程目录      ${app.studio.store.home}`);
    console.log(`Agent 模型    ${status.configured ? `${status.provider} · ${status.model}` : '未配置（其余功能照常可用）'}`);
  });
  const shutdown = () => { void app.close().then(() => process.exit(0), error => { console.error(error); process.exit(1); }); };
  app.server.on('error', error => {
    console.error(error);
    void app.close().then(() => process.exit(1), closeError => { console.error(closeError); process.exit(1); });
  });
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  if (process.platform === 'win32') process.on('SIGBREAK', shutdown);
  // A desktop shell that supervises this host keeps its stdin pipe open. Closing it (a normal quit, or the shell
  // crashing) drains accepted operations and stops the host, which Windows cannot request with a signal.
  if (process.env.CABLE_STUDIO_SUPERVISED === 'stdin') {
    process.stdin.on('end', shutdown);
    process.stdin.on('close', shutdown);
    process.stdin.resume();
  }
}
