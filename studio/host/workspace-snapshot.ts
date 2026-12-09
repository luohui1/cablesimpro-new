// A stopped workspace is copied in full; SQLite's backup API includes committed WAL pages.
// Payload files are streamed. The caller keeps the manifest SHA-256 outside the snapshot.
import Database from 'better-sqlite3';
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync, closeSync, constants, existsSync, fstatSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync, openSync,
  readFileSync, readdirSync, readSync, realpathSync, renameSync, rmSync, unlinkSync, utimesSync, writeFileSync, writeSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { StudioError } from './core.ts';
import { acquireWorkspaceLock, recoverWorkspaceSwap, workspaceRestoreMarker } from './workspace-lock.ts';

const SCHEMA = 'cablesim.studio.workspace/1';
const MAX_MANIFEST = 16 * 1024 * 1024;
const MAX_ENTRIES = 100_000;
const LIBRARY_VERSION = 1;
const SIDECARS = new Set(['library.sqlite-wal', 'library.sqlite-shm', 'library.sqlite-journal']);
const SHA = /^[a-f0-9]{64}$/;
interface Metadata { mode: number; mtime: number }
interface DirectoryEntry extends Metadata { path: string; kind: 'directory' }
interface FileEntry extends Metadata { path: string; kind: 'file'; bytes: number; sha256: string }
type Entry = DirectoryEntry | FileEntry;
interface Manifest {
  schema: typeof SCHEMA;
  created: string;
  root: Metadata;
  library_version: number | null;
  entries: Entry[];
}
interface InventoryEntry extends Metadata { path: string; kind: 'file' | 'directory'; bytes: number; changed: number }
export interface SnapshotReceipt { source: string; sha256: string; created: string; files: number; bytes: number; libraryVersion: number | null }
export interface RestoreReceipt extends SnapshotReceipt { home: string; previousHome?: string }
interface RestoreIntent {
  schema: 'cablesim.studio.workspace-restore/1';
  home: string;
  previousHome: string | null;
  stage: string;
  source: string;
  sha256: string;
}

function failure(message: string, code = 'WORKSPACE_SNAPSHOT_INVALID'): StudioError {
  return new StudioError({ code, message }, 409);
}
const hash = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');
const inside = (parent: string, child: string): boolean => {
  const path = relative(parent, child);
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep));
};

function syncDirectory(path: string): void {
  // Windows does not expose fsync for directory handles through Node.
  if (process.platform === 'win32') return;
  const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function writeIntent(intent: RestoreIntent): void {
  const fd = openSync(workspaceRestoreMarker(intent.home), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try { writeFileSync(fd, JSON.stringify(intent) + '\n'); fsyncSync(fd); } finally { closeSync(fd); }
  syncDirectory(dirname(intent.home));
}

function clearIntent(home: string): void {
  unlinkSync(workspaceRestoreMarker(home));
  syncDirectory(dirname(home));
}

function directory(path: string): string {
  const absolute = resolve(path);
  const stat = lstatSync(absolute);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw failure('工作区和快照必须是真实目录，不能使用符号链接。');
  return realpathSync(absolute);
}

/** Resolve an absent destination through its nearest real ancestor without creating directories. */
function destinationPath(input: string): string {
  let current = resolve(input);
  const suffix: string[] = [];
  for (;;) {
    try {
      lstatSync(current);
      return join(realpathSync(current), ...suffix);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = dirname(current);
      if (parent === current) throw error;
      suffix.unshift(basename(current));
      current = parent;
    }
  }
}

function safePath(path: unknown): asserts path is string {
  // Reject aliases as well as traversal, including Windows device names and alternate data streams.
  if (typeof path !== 'string' || !path || path.length > 2048 || path.split('/').length > 64
      || path.split('/').some(part => !part || part === '.' || part === '..' || /[\\<>:"|?*\u0000-\u001f]/.test(part)
        || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))) {
    throw failure('快照中包含不安全或不可移植的相对路径。');
  }
}

function metadata(value: unknown): value is Metadata {
  if (!value || typeof value !== 'object') return false;
  const item = value as Metadata;
  return Number.isInteger(item.mode) && item.mode >= 0 && item.mode <= 0o777
    && Number.isFinite(item.mtime) && Math.abs(item.mtime) <= 8.64e15;
}

function inventory(root: string): InventoryEntry[] {
  const entries: InventoryEntry[] = [];
  const seen = new Set<string>();
  const visit = (folder: string, prefix: string) => {
    for (const name of readdirSync(folder).sort()) {
      const path = prefix ? prefix + '/' + name : name;
      safePath(path);
      const key = path.normalize('NFC').toLowerCase();
      if (seen.has(key)) throw failure('目录中存在大小写或 Unicode 等价的重复路径，不能生成可移植快照。');
      seen.add(key);
      const full = join(root, ...path.split('/'));
      const stat = lstatSync(full);
      if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile()) || (stat.isFile() && stat.nlink !== 1)) {
        throw failure(`工作区包含链接或特殊文件，未复制：${path}`);
      }
      const kind = stat.isDirectory() ? 'directory' : 'file';
      entries.push({ path, kind, bytes: stat.size, mode: stat.mode & 0o777, mtime: stat.mtimeMs, changed: stat.ctimeMs });
      if (entries.length > MAX_ENTRIES) throw failure('工作区超过 100,000 个文件及目录，未生成快照。');
      if (kind === 'directory') visit(full, path);
    }
  };
  visit(root, '');
  return entries;
}

/** Copy/hash a regular file through one descriptor, refusing links and concurrent changes. */
function copyFile(source: string, output?: string): { bytes: number; sha256: string } {
  let input: number | undefined;
  let target: number | undefined;
  try {
    input = openSync(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const before = fstatSync(input);
    if (!before.isFile() || before.nlink !== 1) throw failure('快照只能包含独立的普通文件。');
    if (output !== undefined) target = openSync(output, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    const digest = createHash('sha256');
    let bytes = 0;
    for (;;) {
      const count = readSync(input, buffer, 0, buffer.length, null);
      if (!count) break;
      digest.update(buffer.subarray(0, count));
      if (target !== undefined) {
        let written = 0;
        while (written < count) written += writeSync(target, buffer, written, count - written);
      }
      bytes += count;
    }
    const after = fstatSync(input);
    if (bytes !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) {
      throw failure('复制期间文件发生变化；请先停止所有使用工作区的进程。', 'WORKSPACE_CHANGED');
    }
    if (target !== undefined) fsyncSync(target);
    return { bytes, sha256: digest.digest('hex') };
  } finally {
    if (input !== undefined) closeSync(input);
    if (target !== undefined) closeSync(target);
  }
}

function checkLibrary(path: string): number {
  let db: Database.Database | undefined;
  try {
    db = new Database(path, { readonly: true, fileMustExist: true });
    const version = db.pragma('user_version', { simple: true });
    if (version !== LIBRARY_VERSION) throw failure(`型号库结构版本为 ${version}；此版本 Studio 仅支持 ${LIBRARY_VERSION}，未恢复。`, 'WORKSPACE_SCHEMA_UNSUPPORTED');
    const foreignKeys = db.pragma('foreign_key_check') as unknown[];
    if (db.pragma('integrity_check', { simple: true }) !== 'ok' || foreignKeys.length) {
      throw failure('型号库完整性检查失败，未恢复。');
    }
    const tables = new Set((db.prepare("select name from sqlite_master where type = 'table'").all() as { name: string }[]).map(item => item.name));
    if (['series', 'spec', 'version', 'result', 'event', 'mapping', 'setting'].some(name => !tables.has(name))) {
      throw failure('快照中的数据库不是完整的 Studio 型号库。');
    }
    return LIBRARY_VERSION;
  } catch (error) {
    if (error instanceof StudioError) throw error;
    throw failure(`无法读取快照型号库：${error instanceof Error ? error.message : String(error)}`);
  } finally { db?.close(); }
}

function readManifest(source: string, expectedSha256?: string): { manifest: Manifest; sha256: string } {
  if (expectedSha256 !== undefined && !SHA.test(expectedSha256)) throw failure('请提供快照创建时返回的 64 位 manifest SHA-256。');
  const fd = openSync(join(source, 'manifest.json'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let bytes: Buffer;
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_MANIFEST) throw failure('快照清单必须是小于 16 MiB 的普通文件。');
    bytes = readFileSync(fd);
  } finally { closeSync(fd); }
  const sha256 = hash(bytes);
  if (expectedSha256 !== undefined && sha256 !== expectedSha256) throw failure('快照清单的 SHA-256 与保存的凭据不符。');
  let manifest: Manifest;
  try { manifest = JSON.parse(bytes.toString('utf8')) as Manifest; }
  catch { throw failure('快照清单不是有效的 JSON。'); }
  if (manifest?.schema !== SCHEMA || !metadata(manifest.root) || typeof manifest.created !== 'string'
      || !Number.isFinite(Date.parse(manifest.created)) || !Array.isArray(manifest.entries) || manifest.entries.length > MAX_ENTRIES
      || (manifest.library_version !== null && manifest.library_version !== LIBRARY_VERSION)) throw failure('不支持此快照结构版本或清单格式。');
  const paths = new Map<string, Entry>();
  const aliases = new Set<string>();
  for (const entry of manifest.entries) {
    if (!metadata(entry)) throw failure('快照清单的文件元数据无效。');
    safePath(entry.path);
    const alias = entry.path.normalize('NFC').toLowerCase();
    if (aliases.has(alias)) throw failure('快照清单包含重复或等价路径。');
    aliases.add(alias);
    if (entry.kind !== 'directory' && (entry.kind !== 'file' || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || !SHA.test(entry.sha256))) {
      throw failure('快照清单的文件摘要无效。');
    }
    paths.set(entry.path, entry);
  }
  for (const path of paths.keys()) {
    const parts = path.split('/');
    for (let end = 1; end < parts.length; end++) {
      if (paths.get(parts.slice(0, end).join('/'))?.kind !== 'directory') throw failure('快照清单缺少父目录，或把文件当作目录。');
    }
  }
  if ([...SIDECARS].some(path => paths.has(path)) || paths.has('library.sqlite') !== (manifest.library_version !== null)
      || (manifest.library_version !== null && paths.get('library.sqlite')?.kind !== 'file')) {
    throw failure('型号库清单不完整，或包含未经合并的 SQLite 日志。');
  }
  return { manifest, sha256 };
}

function receipt(source: string, manifest: Manifest, sha256: string): SnapshotReceipt {
  const files = manifest.entries.filter((entry): entry is FileEntry => entry.kind === 'file');
  return { source, sha256, created: manifest.created, files: files.length, bytes: files.reduce((sum, file) => sum + file.bytes, 0),
    libraryVersion: manifest.library_version };
}

function validatePayload(data: string, manifest: Manifest): void {
  const actual = inventory(directory(data));
  if (actual.length !== manifest.entries.length) throw failure('快照文件数量与清单不符。');
  const expected = new Map(manifest.entries.map(entry => [entry.path, entry]));
  for (const item of actual) {
    const entry = expected.get(item.path);
    if (!entry || entry.kind !== item.kind) throw failure(`快照包含未登记或类型不符的路径：${item.path}`);
    if (entry.kind === 'file') {
      const checked = copyFile(join(data, ...entry.path.split('/')));
      if (checked.bytes !== entry.bytes || checked.sha256 !== entry.sha256) throw failure(`快照文件摘要不符：${entry.path}`);
    }
  }
  if (manifest.library_version !== null) checkLibrary(join(data, 'library.sqlite'));
}

export function verifyWorkspaceSnapshot(input: string, expectedSha256?: string): SnapshotReceipt {
  const source = directory(input);
  if (readdirSync(source).sort().join('\n') !== 'data\nmanifest.json') throw failure('快照根目录只能包含 manifest.json 和 data。');
  const { manifest, sha256 } = readManifest(source, expectedSha256);
  validatePayload(join(source, 'data'), manifest);
  return receipt(source, manifest, sha256);
}

export async function snapshotWorkspace(input: string, destination: string): Promise<SnapshotReceipt> {
  directory(input);
  const lock = acquireWorkspaceLock(input);
  let stage: string | undefined;
  try {
    const home = directory(lock.home);
    const output = destinationPath(destination);
    if (inside(home, output) || inside(output, home)) throw failure('快照目录不能位于工作区内，也不能包含工作区。');
    if (existsSync(output) || (() => { try { lstatSync(output); return true; } catch { return false; } })()) throw failure('快照目标已存在；请选择一个新目录。');
    mkdirSync(dirname(output), { recursive: true });
    const original = inventory(home);
    const library = original.find(entry => entry.path === 'library.sqlite');
    if (library && library.kind !== 'file') throw failure('library.sqlite 不是普通文件。');
    if (original.some(entry => SIDECARS.has(entry.path) && entry.kind !== 'file')) throw failure('SQLite 日志路径不是普通文件。');
    if (!library && original.some(entry => SIDECARS.has(entry.path))) throw failure('工作区缺少型号库主文件，却存在 SQLite 日志。');
    stage = mkdtempSync(join(dirname(output), '.studio-snapshot-'));
    const data = join(stage, 'data');
    mkdirSync(data, { mode: 0o700 });
    const entries: Entry[] = [];
    for (const item of original) {
      if (SIDECARS.has(item.path)) continue;
      const target = join(data, ...item.path.split('/'));
      const common = { path: item.path, mode: item.mode, mtime: item.mtime };
      if (item.kind === 'directory') { mkdirSync(target, { mode: 0o700 }); entries.push({ ...common, kind: 'directory' }); }
      else if (item.path === 'library.sqlite') {
        checkLibrary(join(home, item.path));
        const db = new Database(join(home, item.path), { readonly: true, fileMustExist: true });
        try { await db.backup(target); } finally { db.close(); }
        // A self-contained copy must not create sidecars when later verified read-only.
        const copied = new Database(target, { fileMustExist: true });
        try { copied.pragma('journal_mode = DELETE'); } finally { copied.close(); }
        const fd = openSync(target, constants.O_RDWR);
        try { fsyncSync(fd); } finally { closeSync(fd); }
        entries.push({ ...common, kind: 'file', ...copyFile(target) });
      } else entries.push({ ...common, kind: 'file', ...copyFile(join(home, ...item.path.split('/')), target) });
    }
    const stable = (items: InventoryEntry[]) => items.filter(item => !SIDECARS.has(item.path) && item.path !== 'library.sqlite');
    if (JSON.stringify(stable(inventory(home))) !== JSON.stringify(stable(original))) throw failure('快照期间工作区发生变化，请停止其他写入进程后重试。', 'WORKSPACE_CHANGED');
    const homeStat = lstatSync(home);
    const manifest: Manifest = { schema: SCHEMA, created: new Date().toISOString(), root: { mode: homeStat.mode & 0o777, mtime: homeStat.mtimeMs },
      library_version: library ? LIBRARY_VERSION : null, entries };
    const bytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
    if (bytes.length > MAX_MANIFEST) throw failure('快照清单超过 16 MiB，未生成快照。');
    const fd = openSync(join(stage, 'manifest.json'), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
    try { writeFileSync(fd, bytes); fsyncSync(fd); } finally { closeSync(fd); }
    verifyWorkspaceSnapshot(stage, hash(bytes));
    for (const item of [...entries].reverse()) if (item.kind === 'directory') syncDirectory(join(data, ...item.path.split('/')));
    syncDirectory(data);
    syncDirectory(stage);
    if (existsSync(output)) throw failure('快照目标已被其他进程创建，未覆盖。');
    renameSync(stage, output);
    stage = undefined;
    syncDirectory(dirname(output));
    return receipt(output, manifest, hash(bytes));
  } finally {
    if (stage) rmSync(stage, { recursive: true, force: true });
    lock.release();
  }
}

function applyMetadata(path: string, item: Metadata): void {
  chmodSync(path, item.mode);
  utimesSync(path, item.mtime / 1000, item.mtime / 1000);
}

export async function restoreWorkspace(input: string, snapshot: string, expectedSha256: string,
  options: { confirmReplace?: boolean } = {}): Promise<RestoreReceipt> {
  if (!SHA.test(expectedSha256)) throw failure('恢复必须提供快照创建时保存的 manifest SHA-256。');
  const source = directory(snapshot);
  const destination = destinationPath(input);
  if (inside(destination, source) || inside(source, destination)) throw failure('恢复来源与工作区不能相互包含。');
  const lock = acquireWorkspaceLock(input);
  let stage: string | undefined;
  let previousHome: string | undefined;
  try {
    const home = lock.home;
    const checked = verifyWorkspaceSnapshot(source, expectedSha256);
    if (inside(home, checked.source) || inside(checked.source, home)) throw failure('恢复来源与工作区不能相互包含。');
    const existed = existsSync(home);
    if (existed && !options.confirmReplace) throw failure('目标工作区已存在；请先停服，并显式传入 --confirm-replace。', 'WORKSPACE_REPLACE_CONFIRMATION_REQUIRED');
    // Re-read the trusted manifest; stage every byte and check the stage before touching the old home.
    const { manifest } = readManifest(checked.source, expectedSha256);
    stage = mkdtempSync(join(dirname(home), '.studio-restore-'));
    const directories = manifest.entries.filter((entry): entry is DirectoryEntry => entry.kind === 'directory')
      .sort((a, b) => a.path.split('/').length - b.path.split('/').length);
    for (const entry of directories) mkdirSync(join(stage, ...entry.path.split('/')), { mode: 0o700 });
    for (const entry of manifest.entries) {
      if (entry.kind !== 'file') continue;
      const target = join(stage, ...entry.path.split('/'));
      const actual = copyFile(join(checked.source, 'data', ...entry.path.split('/')), target);
      if (actual.bytes !== entry.bytes || actual.sha256 !== entry.sha256) throw failure(`恢复期间快照文件发生变化：${entry.path}`);
    }
    validatePayload(stage, manifest);
    for (const entry of [...directories].reverse()) syncDirectory(join(stage, ...entry.path.split('/')));
    syncDirectory(stage);
    for (const entry of manifest.entries) if (entry.kind === 'file') applyMetadata(join(stage, ...entry.path.split('/')), entry);
    for (const entry of directories.reverse()) applyMetadata(join(stage, ...entry.path.split('/')), entry);
    applyMetadata(stage, manifest.root);
    if (existed) previousHome = join(dirname(home), `${basename(home)}.before-restore-${randomBytes(8).toString('hex')}`);
    else if (existsSync(home)) throw failure('目标工作区已被其他进程创建，未覆盖。');
    writeIntent({ schema: 'cablesim.studio.workspace-restore/1', home, previousHome: previousHome ?? null, stage,
      source: checked.source, sha256: expectedSha256 });
    if (previousHome) { renameSync(home, previousHome); syncDirectory(dirname(home)); }
    try { renameSync(stage, home); }
    catch (error) {
      if (previousHome) { renameSync(previousHome, home); previousHome = undefined; syncDirectory(dirname(home)); }
      clearIntent(home);
      throw error;
    }
    stage = undefined;
    syncDirectory(dirname(home));
    clearIntent(home);
    return { ...checked, home, ...(previousHome ? { previousHome } : {}) };
  } finally {
    // An interrupted/ambiguous swap retains every candidate for explicit recovery.
    if (stage && !existsSync(workspaceRestoreMarker(lock.home))) rmSync(stage, { recursive: true, force: true });
    lock.release();
  }
}

/** Recover only states implied by the two recorded renames; ambiguity never deletes a candidate. */
export function recoverWorkspaceRestore(input: string): { home: string; action: 'rolled_back' | 'cancelled' | 'completed'; retainedStage?: string; previousHome?: string } {
  return recoverWorkspaceSwap(input, home => {
    const marker = workspaceRestoreMarker(home);
    let intent: RestoreIntent;
    const fd = openSync(marker, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 64 * 1024) throw failure('恢复标记无效，请停止 Studio 后人工检查保留目录。');
      try { intent = JSON.parse(readFileSync(fd, 'utf8')) as RestoreIntent; }
      catch { throw failure('恢复标记不完整，请停止 Studio 后人工检查保留目录。'); }
    } finally { closeSync(fd); }
    const sibling = (path: unknown): path is string => typeof path === 'string' && dirname(path) === dirname(home) && resolve(path) === path;
    if (!intent || typeof intent !== 'object' || Array.isArray(intent) || intent.schema !== 'cablesim.studio.workspace-restore/1' || intent.home !== home || !sibling(intent.stage)
        || !/^\.studio-restore-[A-Za-z0-9]{6}$/.test(basename(intent.stage))
        || (intent.previousHome !== null && (!sibling(intent.previousHome)
          || !intent.previousHome.startsWith(home + '.before-restore-') || !/^[a-f0-9]{16}$/.test(intent.previousHome.slice((home + '.before-restore-').length))))
        || typeof intent.source !== 'string' || !isAbsolute(intent.source) || !SHA.test(intent.sha256)
        || inside(home, intent.source) || inside(intent.source, home)) throw failure('恢复标记的目录身份不符；未移动或删除任何数据。');
    const hasDirectory = (path: string): boolean => {
      try {
        const stat = lstatSync(path);
        if (!stat.isDirectory() || stat.isSymbolicLink()) throw failure('恢复候选不是普通目录；未移动或删除任何数据。');
        return true;
      } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
    };
    const hasHome = hasDirectory(home);
    const hasStage = hasDirectory(intent.stage);
    const hasPrevious = intent.previousHome !== null && hasDirectory(intent.previousHome);
    if (!hasHome && hasPrevious && hasStage) {
      renameSync(intent.previousHome!, home);
      syncDirectory(dirname(home));
      clearIntent(home);
      return { home, action: 'rolled_back', retainedStage: intent.stage };
    }
    if (hasStage && !hasPrevious && hasHome === (intent.previousHome !== null)) {
      clearIntent(home);
      return { home, action: 'cancelled', retainedStage: intent.stage };
    }
    if (hasHome && !hasStage && hasPrevious === (intent.previousHome !== null)) {
      // The new home is accepted only if every byte matches the original trusted snapshot.
      verifyWorkspaceSnapshot(intent.source, intent.sha256);
      const { manifest } = readManifest(intent.source, intent.sha256);
      validatePayload(home, manifest);
      clearIntent(home);
      return { home, action: 'completed', ...(intent.previousHome ? { previousHome: intent.previousHome } : {}) };
    }
    throw failure(`恢复目录状态不明确；未移动或删除数据。请停止 Studio 后检查 ${marker} 中记录的工作区、替换前目录和暂存目录。`, 'WORKSPACE_RESTORE_PENDING');
  });
}
