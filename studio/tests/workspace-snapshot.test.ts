import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import Database from 'better-sqlite3';
import { StudioError } from '../host/core.ts';
import { Library } from '../host/library.ts';
import { acquireWorkspaceLock, recoverWorkspaceLock, workspaceRestoreMarker } from '../host/workspace-lock.ts';
import { recoverWorkspaceRestore, restoreWorkspace, snapshotWorkspace, verifyWorkspaceSnapshot } from '../host/workspace-snapshot.ts';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const code = (value: string) => (error: unknown) => error instanceof StudioError && error.code === value;
const invalid = code('WORKSPACE_SNAPSHOT_INVALID');

function fixture(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), 'cablesim-workspace-test-'));
  const home = join(root, 'home');
  mkdirSync(home);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path: string, content: string | Buffer) => {
    const parts = path.split('/');
    mkdirSync(join(home, ...parts.slice(0, -1)), { recursive: true });
    writeFileSync(join(home, ...parts), content);
  };
  return { root, home, put };
}

test('snapshot restores the complete workspace, consolidated WAL, empty directories and file metadata', async t => {
  const { root, home, put } = fixture(t);
  const library = new Library(home);
  library.db.pragma('wal_autocheckpoint = 0');
  library.setSetting('saved-review', 'reviewed-by-engineer');
  assert.ok(lstatSync(join(home, 'library.sqlite-wal')).size > 0, 'the committed setting is still in WAL');
  const originals = {
    'projects/p-123/project.json': '{"revision":7}',
    'projects/p-123/runs/run-123/record.json': '{"inputs_sha256":"kept"}',
    'projects/p-123/reports/run-123.html': '<html>原计算书</html>',
    'uploads/u-123/厂家结构表.xlsx': 'original structure bytes',
    'specifications/sheet-123/specification.pdf': '%PDF-kept',
    'specifications/sheet-123/snapshot.json': '{"review":"reviewed"}',
    'cad/model-version/solid.cad': 'saved native artifact',
    'agent/sessions/session.jsonl': '{"role":"user","text":"kept"}\n',
    'future-component/unknown.dat': 'included without a hard-coded allowlist',
  };
  for (const [path, content] of Object.entries(originals)) put(path, content);
  mkdirSync(join(home, 'agent', 'workspace', 'empty'), { recursive: true });
  const report = join(home, 'projects/p-123/reports/run-123.html');
  const timestamp = new Date('2025-01-02T03:04:05Z');
  chmodSync(report, 0o640);
  utimesSync(report, timestamp, timestamp);
  const saved = await snapshotWorkspace(home, join(root, 'snapshot'));
  library.close();
  assert.equal(saved.files, Object.keys(originals).length + 1);
  assert.equal(saved.libraryVersion, 1);
  assert.equal(saved.sha256, sha(readFileSync(join(saved.source, 'manifest.json'))));
  assert.deepEqual(verifyWorkspaceSnapshot(saved.source, saved.sha256), saved);
  assert.equal(existsSync(join(saved.source, 'data/library.sqlite-wal')), false);
  assert.equal(existsSync(join(saved.source, 'data/library.sqlite-shm')), false);
  assert.deepEqual(readdirSync(saved.source).sort(), ['data', 'manifest.json']);

  put('projects/p-123/project.json', '{"revision":8}');
  put('post-snapshot.txt', 'must survive in previous home');
  await assert.rejects(restoreWorkspace(home, saved.source, saved.sha256), code('WORKSPACE_REPLACE_CONFIRMATION_REQUIRED'));
  assert.equal(readFileSync(join(home, 'post-snapshot.txt'), 'utf8'), 'must survive in previous home');
  const restored = await restoreWorkspace(home, saved.source, saved.sha256, { confirmReplace: true });
  assert.ok(restored.previousHome);
  assert.equal(readFileSync(join(restored.previousHome, 'post-snapshot.txt'), 'utf8'), 'must survive in previous home');
  assert.equal(existsSync(join(home, 'post-snapshot.txt')), false);
  for (const [path, content] of Object.entries(originals)) assert.equal(readFileSync(join(home, path), 'utf8'), content);
  assert.deepEqual(readdirSync(join(home, 'agent/workspace/empty')), []);
  if (process.platform !== 'win32') assert.equal(lstatSync(report).mode & 0o777, 0o640);
  assert.equal(lstatSync(report).mtimeMs, timestamp.getTime());
  const read = new Library(home);
  try { assert.equal(read.setting('saved-review'), 'reviewed-by-engineer'); } finally { read.close(); }
  const another = await restoreWorkspace(join(root, 'another'), saved.source, saved.sha256);
  assert.equal(another.previousHome, undefined, 'a new destination needs no replacement confirmation');
  assert.equal(readFileSync(join(another.home, 'projects/p-123/project.json'), 'utf8'), originals['projects/p-123/project.json']);
});

test('tampered bytes, changed manifest and extra payload are rejected before replacing anything', async t => {
  const { root, home, put } = fixture(t);
  put('data.txt', 'original');
  const saved = await snapshotWorkspace(home, join(root, 'snapshot'));
  const destination = join(root, 'destination');
  mkdirSync(destination);
  writeFileSync(join(destination, 'kept.txt'), 'keep me');
  writeFileSync(join(saved.source, 'data/data.txt'), 'tampered');
  await assert.rejects(restoreWorkspace(destination, saved.source, saved.sha256, { confirmReplace: true }), invalid);
  assert.equal(readFileSync(join(destination, 'kept.txt'), 'utf8'), 'keep me');
  writeFileSync(join(saved.source, 'data/data.txt'), 'original');
  const manifest = readFileSync(join(saved.source, 'manifest.json'));
  writeFileSync(join(saved.source, 'manifest.json'), Buffer.concat([manifest, Buffer.from(' ')]));
  assert.throws(() => verifyWorkspaceSnapshot(saved.source, saved.sha256), invalid);
  writeFileSync(join(saved.source, 'manifest.json'), manifest);
  writeFileSync(join(saved.source, 'data/unlisted.txt'), 'hidden extra');
  assert.throws(() => verifyWorkspaceSnapshot(saved.source, saved.sha256), invalid);
  assert.equal(readFileSync(join(destination, 'kept.txt'), 'utf8'), 'keep me');
  assert.equal(readdirSync(root).some(name => name.includes('before-restore')), false);
});

test('unsafe manifest aliases, traversal, device names and file-as-parent are rejected even with matching manifest digest', async t => {
  const { root, home, put } = fixture(t);
  put('nested/data.txt', 'original');
  const saved = await snapshotWorkspace(home, join(root, 'snapshot'));
  const original = JSON.parse(readFileSync(join(saved.source, 'manifest.json'), 'utf8'));
  for (const path of ['../escape', '/absolute', 'C:/drive', 'nested\\escape', 'NUL.txt', 'AUX', 'COM¹.txt', 'CONOUT$', 'nested/..', 'trailing.', 'trailing ', 'x:stream']) {
    const changed = structuredClone(original);
    changed.entries.find((entry: { kind: string }) => entry.kind === 'file').path = path;
    const bytes = Buffer.from(JSON.stringify(changed));
    writeFileSync(join(saved.source, 'manifest.json'), bytes);
    assert.throws(() => verifyWorkspaceSnapshot(saved.source, sha(bytes)), invalid, path);
  }
  for (const path of ['nested/DATA.txt', 'nested/data.txt/child']) {
    const changed = structuredClone(original);
    changed.entries.push({ ...changed.entries.find((entry: { kind: string }) => entry.kind === 'file'), path });
    const bytes = Buffer.from(JSON.stringify(changed));
    writeFileSync(join(saved.source, 'manifest.json'), bytes);
    assert.throws(() => verifyWorkspaceSnapshot(saved.source, sha(bytes)), invalid, path);
  }
  assert.equal(existsSync(join(root, 'escape')), false);
});

test('symlinks, unsafe destination ancestry and existing outputs fail closed', async t => {
  const { root, home, put } = fixture(t);
  put('file.txt', 'original');
  const saved = await snapshotWorkspace(home, join(root, 'snapshot'));
  await assert.rejects(snapshotWorkspace(home, saved.source), invalid);
  await assert.rejects(snapshotWorkspace(home, join(home, 'nested')), invalid);
  await assert.rejects(snapshotWorkspace(home, join(home, 'nested/deeper/snapshot')), invalid);
  assert.equal(existsSync(join(home, 'nested')), false, 'rejected destinations do not modify the source');
  const alias = join(root, 'alias');
  symlinkSync(home, alias, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(snapshotWorkspace(home, join(alias, 'nested')), invalid);
  assert.throws(() => acquireWorkspaceLock(alias), code('WORKSPACE_LOCK_INVALID'));
  await assert.rejects(restoreWorkspace(join(saved.source, 'target'), saved.source, saved.sha256), invalid);
  await assert.rejects(restoreWorkspace(join(saved.source, 'target/deeper/home'), saved.source, saved.sha256), invalid);
  assert.equal(existsSync(join(saved.source, 'target')), false, 'restore ancestry errors leave the snapshot unchanged');
  symlinkSync(join(home, 'file.txt'), join(home, 'linked.txt'));
  await assert.rejects(snapshotWorkspace(home, join(root, 'linked-snapshot')), invalid);
  assert.equal(existsSync(join(root, 'linked-snapshot')), false);
  rmSync(join(saved.source, 'data/file.txt'));
  symlinkSync(join(home, 'file.txt'), join(saved.source, 'data/file.txt'));
  assert.throws(() => verifyWorkspaceSnapshot(saved.source, saved.sha256), invalid);
});

test('a future library schema is rejected and the target workspace stays intact', async t => {
  const { root, home } = fixture(t);
  const library = new Library(home);
  library.setSetting('meaning', 'original');
  library.close();
  const saved = await snapshotWorkspace(home, join(root, 'snapshot'));
  const file = join(saved.source, 'data/library.sqlite');
  const future = new Database(file);
  future.pragma('user_version = 2');
  future.close();
  const manifest = JSON.parse(readFileSync(join(saved.source, 'manifest.json'), 'utf8'));
  const entry = manifest.entries.find((item: { path: string }) => item.path === 'library.sqlite');
  entry.sha256 = sha(readFileSync(file));
  const bytes = Buffer.from(JSON.stringify(manifest));
  writeFileSync(join(saved.source, 'manifest.json'), bytes);
  await assert.rejects(restoreWorkspace(home, saved.source, sha(bytes), { confirmReplace: true }), code('WORKSPACE_SCHEMA_UNSUPPORTED'));
  const kept = new Library(home);
  try { assert.equal(kept.setting('meaning'), 'original'); } finally { kept.close(); }
});

test('the external lock excludes snapshot and restore, and a crashed owner requires explicit recovery', async t => {
  const { root, home, put } = fixture(t);
  put('file.txt', 'original');
  const saved = await snapshotWorkspace(home, join(root, 'snapshot'));
  const module = pathToFileURL(join(import.meta.dirname, '../host/workspace-lock.ts')).href;
  const child = spawn(process.execPath, ['--input-type=module', '-e',
    `import { acquireWorkspaceLock } from ${JSON.stringify(module)}; const lock = acquireWorkspaceLock(process.argv[1]); console.log(lock.path); setInterval(() => {}, 1000);`, home], { stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); });
  const [ready] = await once(child.stdout, 'data');
  const lockPath = String(ready).trim();
  assert.equal(join(home, '..', '.' + 'home' + '.studio-lock'), lockPath);
  assert.throws(() => acquireWorkspaceLock(home), code('WORKSPACE_BUSY'));
  assert.throws(() => recoverWorkspaceLock(home), code('WORKSPACE_BUSY'));
  await assert.rejects(snapshotWorkspace(home, join(root, 'locked-snapshot')), code('WORKSPACE_BUSY'));
  await assert.rejects(restoreWorkspace(home, saved.source, saved.sha256, { confirmReplace: true }), code('WORKSPACE_BUSY'));
  child.kill('SIGKILL');
  await once(child, 'close');
  assert.throws(() => acquireWorkspaceLock(home), code('WORKSPACE_BUSY'), 'a dead owner is not silently replaced');
  writeFileSync(lockPath + '.recovery', 'another recovery process');
  assert.throws(() => recoverWorkspaceLock(home), code('WORKSPACE_BUSY'), 'recovery itself is serialized');
  rmSync(lockPath + '.recovery');
  assert.equal(recoverWorkspaceLock(home).pid, child.pid);
  const lock = acquireWorkspaceLock(home);
  lock.release();
  lock.release();
  assert.equal(existsSync(lock.path), false);
});

test('foreign-host and malformed locks cannot be recovered', t => {
  const { home } = fixture(t);
  const lock = acquireWorkspaceLock(home);
  const original = readFileSync(lock.path);
  const owner = JSON.parse(original.toString());
  owner.host = 'another-computer.invalid';
  writeFileSync(lock.path, JSON.stringify(owner));
  assert.throws(() => recoverWorkspaceLock(home), code('WORKSPACE_LOCK_INVALID'));
  writeFileSync(lock.path, '{incomplete');
  assert.throws(() => recoverWorkspaceLock(home), code('WORKSPACE_LOCK_INVALID'));
  writeFileSync(lock.path, original);
  lock.release();
});

test('a killed restore between renames cannot start an empty workspace and explicitly rolls back to retained data', async t => {
  const { root, home, put } = fixture(t);
  put('file.txt', 'snapshot version');
  const saved = await snapshotWorkspace(home, join(root, 'snapshot'));
  put('file.txt', 'last user changes');
  const module = pathToFileURL(join(import.meta.dirname, '../host/workspace-snapshot.ts')).href;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const [home, source, sha] = process.argv.slice(1);
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => { rename(from, to); if (from === home) process.kill(process.pid, 'SIGKILL'); };
    syncBuiltinESMExports();
    const { restoreWorkspace } = await import(${JSON.stringify(module)});
    await restoreWorkspace(home, source, sha, { confirmReplace: true });
  `, home, saved.source, saved.sha256], { encoding: 'utf8' });
  assert.equal(child.signal, 'SIGKILL', child.stderr);
  assert.equal(existsSync(home), false);
  const intent = JSON.parse(readFileSync(workspaceRestoreMarker(home), 'utf8'));
  assert.equal(readFileSync(join(intent.previousHome, 'file.txt'), 'utf8'), 'last user changes');
  assert.throws(() => acquireWorkspaceLock(home), code('WORKSPACE_RESTORE_PENDING'));
  assert.throws(() => recoverWorkspaceLock(home), code('WORKSPACE_RESTORE_PENDING'));
  assert.equal(existsSync(home), false, 'neither startup nor ordinary unlock may recreate the missing home');
  const recovered = recoverWorkspaceRestore(home);
  assert.equal(recovered.action, 'rolled_back');
  assert.equal(readFileSync(join(home, 'file.txt'), 'utf8'), 'last user changes');
  assert.equal(readFileSync(join(recovered.retainedStage!, 'file.txt'), 'utf8'), 'snapshot version');
  assert.equal(existsSync(workspaceRestoreMarker(home)), false);
  const lock = acquireWorkspaceLock(home);
  lock.release();
});

test('a killed restore after publication clears its intent only when the new home still matches the trusted snapshot', async t => {
  const { root, home, put } = fixture(t);
  put('file.txt', 'snapshot version');
  const saved = await snapshotWorkspace(home, join(root, 'snapshot'));
  put('file.txt', 'last user changes');
  const module = pathToFileURL(join(import.meta.dirname, '../host/workspace-snapshot.ts')).href;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const [home, source, sha] = process.argv.slice(1);
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => { rename(from, to); if (to === home) process.kill(process.pid, 'SIGKILL'); };
    syncBuiltinESMExports();
    const { restoreWorkspace } = await import(${JSON.stringify(module)});
    await restoreWorkspace(home, source, sha, { confirmReplace: true });
  `, home, saved.source, saved.sha256], { encoding: 'utf8' });
  assert.equal(child.signal, 'SIGKILL', child.stderr);
  assert.equal(readFileSync(join(home, 'file.txt'), 'utf8'), 'snapshot version');
  assert.throws(() => acquireWorkspaceLock(home), code('WORKSPACE_RESTORE_PENDING'));
  put('file.txt', 'unexplained change after interruption');
  assert.throws(() => recoverWorkspaceRestore(home), invalid);
  assert.ok(existsSync(workspaceRestoreMarker(home)), 'failed recovery leaves the guard intact');
  put('file.txt', 'snapshot version');
  const cli = join(import.meta.dirname, '../scripts/workspace.ts');
  const recovered = spawnSync(process.execPath, [cli, 'recover-restore', '--home', home, '--confirm-recover'], { encoding: 'utf8' });
  assert.equal(recovered.status, 0, recovered.stderr);
  const result = JSON.parse(recovered.stdout);
  assert.equal(result.action, 'completed');
  assert.equal(readFileSync(join(result.previousHome, 'file.txt'), 'utf8'), 'last user changes');
  const lock = acquireWorkspaceLock(home);
  lock.release();
});

test('the command line emits a reusable receipt and refuses restore without its digest', async t => {
  const { root, home, put } = fixture(t);
  put('file.txt', 'original');
  const cli = join(import.meta.dirname, '../scripts/workspace.ts');
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
  const saved = run('snapshot', '--home', home, '--output', join(root, 'snapshot'));
  assert.equal(saved.status, 0, saved.stderr);
  const receipt = JSON.parse(saved.stdout);
  const verified = run('verify', '--source', receipt.source, '--sha256', receipt.sha256);
  assert.equal(verified.status, 0, verified.stderr);
  assert.deepEqual(JSON.parse(verified.stdout), receipt);
  const rejected = run('restore', '--home', home, '--source', receipt.source, '--confirm-replace');
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /--sha256/);
  assert.equal(run('unlock', '--home', home).status, 1);
  assert.equal(run('recover-restore', '--home', home).status, 1);
  assert.equal(run('snapshot', '--home', home, '--output', join(root, 'invalid'), '--confirm-replace').status, 1);
});
