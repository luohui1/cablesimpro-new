// Workspace ownership lasts until every accepted operation and persisted batch has stopped writing.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import { createApp, type App } from '../host/server.ts';
import { acquireWorkspaceLock } from '../host/workspace-lock.ts';
import type { LibraryJob } from '../shared/types.ts';

function barrier() {
  let release!: () => void;
  const promise = new Promise<void>(done => { release = done; });
  return { promise, release };
}
const nextTurn = () => new Promise<void>(done => setImmediate(done));
const busy = (home: string) => assert.throws(() => acquireWorkspaceLock(home), { code: 'WORKSPACE_BUSY' });
const available = (home: string) => { const lock = acquireWorkspaceLock(home); lock.release(); };

test('a workspace has one app owner and repeated close is safe', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'studio-owner-'));
  const home = join(directory, 'workspace');
  const app = createApp({ home, runtime: null });
  try {
    assert.throws(() => createApp({ home, runtime: null }), { code: 'WORKSPACE_BUSY' });
    busy(home);
    const first = app.close();
    assert.equal(app.close(), first, 'concurrent close calls share the same completion');
    await first;
    await app.close();
    assert.equal(app.studio.library.db.open, false);
    available(home);
    const reopened = createApp({ home, runtime: null });
    await reopened.close();
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('startup errors release workspace ownership before a corrected retry', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'studio-startup-'));
  const home = join(directory, 'workspace');
  mkdirSync(home);
  writeFileSync(join(home, 'projects'), 'not a directory');
  try {
    assert.throws(() => createApp({ home, runtime: null }));
    available(home);
    rmSync(join(home, 'projects'));
    const app = createApp({ home, runtime: null });
    await app.close();
    available(home);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('a future database version is rejected without rewriting or migrating it', () => {
  const directory = mkdtempSync(join(tmpdir(), 'studio-schema-'));
  const home = join(directory, 'workspace');
  mkdirSync(home);
  const file = join(home, 'library.sqlite');
  const database = new Database(file);
  database.exec('create table future_record (value text); insert into future_record values (\'keep\')');
  database.pragma('user_version = 777');
  database.close();
  const before = readFileSync(file);
  try {
    assert.throws(() => createApp({ home, runtime: null }), { code: 'WORKSPACE_VERSION_UNSUPPORTED' });
    assert.deepEqual(readFileSync(file), before);
    available(home);
    const observed = new Database(file, { readonly: true });
    try {
      assert.equal(observed.pragma('user_version', { simple: true }), 777);
      assert.deepEqual(observed.prepare('select value from future_record').get(), { value: 'keep' });
    } finally { observed.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('close drains an accepted asynchronous chat request before closing the agent or releasing ownership', { timeout: 10_000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'studio-drain-'));
  const home = join(directory, 'workspace');
  const app = createApp({ home, runtime: null });
  const entered = barrier();
  const finish = barrier();
  const order: string[] = [];
  const originalClose = app.agent.close.bind(app.agent);
  app.agent.send = async () => {
    entered.release();
    await finish.promise;
    app.studio.library.setSetting('accepted-request', 'saved');
    order.push('request finished');
    return { session: 'test-session', accepted: 'started' };
  };
  app.agent.close = async () => { order.push('agent closed'); await originalClose(); };
  await new Promise<void>(done => app.server.listen(0, '127.0.0.1', done));
  const address = app.server.address() as AddressInfo;
  const request = fetch(`http://127.0.0.1:${address.port}/api/chat/messages`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'test' }),
  }).then(() => undefined, () => undefined); // Closing the socket must not discard the accepted operation.
  try {
    await entered.promise;
    const closing = app.close();
    await nextTurn();
    assert.deepEqual(order, []);
    assert.equal(app.studio.library.db.open, true);
    busy(home);
    finish.release();
    await closing;
    await request;
    assert.deepEqual(order, ['request finished', 'agent closed']);
    available(home);
    const reopened = createApp({ home, runtime: null });
    try { assert.equal(reopened.studio.library.setting('accepted-request'), 'saved'); }
    finally { await reopened.close(); }
  } finally {
    finish.release();
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('close waits for a real background product batch to save its result and terminal job', { timeout: 90_000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'studio-batch-'));
  const home = join(directory, 'workspace');
  const app = createApp({ home, runtime: null });
  const entered = barrier();
  const finish = barrier();
  let reopened: App | undefined;
  try {
    await app.studio.ready();
    const spec = 'huayuan.yjv22-15kv-240';
    const series = app.studio.library.seriesOfSpec(spec)!;
    assert.ok(series);
    const originalCall = app.studio.core.call.bind(app.studio.core);
    app.studio.core.call = async <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
      if (method === 'product.compute') { entered.release(); await finish.promise; }
      return originalCall<T>(method, params);
    };
    const job = await app.studio.invoke('library.compute', { series, specs: [spec], kinds: ['check'], force: true }, { by: 'human' }) as LibraryJob;
    await entered.promise;
    assert.equal(job.state, 'running');
    const closing = app.close();
    await nextTurn();
    assert.equal(app.studio.library.db.open, true);
    busy(home);
    finish.release();
    await closing;
    assert.equal(job.state, 'done', JSON.stringify(job.error));
    available(home);
    reopened = createApp({ home, runtime: null });
    assert.ok(reopened.studio.library.specView(spec).results.check?.rows?.length);
    assert.equal(JSON.parse(reopened.studio.library.setting('product.job')!).state, 'done');
  } finally {
    finish.release();
    await app.close();
    await reopened?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
