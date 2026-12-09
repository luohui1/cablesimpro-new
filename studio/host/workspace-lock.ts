// The owner file is beside the home, so replacing a workspace cannot discard its lock.
import { randomBytes } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { basename, dirname, join, parse, resolve } from 'node:path';
import { StudioError } from './core.ts';

interface Owner {
  schema: 'cablesim.studio.workspace-lock/1';
  pid: number;
  host: string;
  token: string;
  created: string;
}

export interface WorkspaceLock { home: string; path: string; release(): void }

function invalid(message: string): StudioError {
  return new StudioError({ code: 'WORKSPACE_LOCK_INVALID', message }, 409);
}

/** Canonicalize the parent, but never follow a link standing in for the home itself. */
export function workspaceLocation(input: string): string {
  const absolute = resolve(input);
  if (absolute === parse(absolute).root) throw invalid('不能把文件系统根目录用作 Studio 工作区。');
  mkdirSync(dirname(absolute), { recursive: true });
  const home = join(realpathSync(dirname(absolute)), basename(absolute));
  try {
    const stat = lstatSync(home);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw invalid('Studio 工作区必须是真实目录，不能是文件或符号链接。');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return home;
}

function lockPath(home: string): string { return join(dirname(home), `.${basename(home)}.studio-lock`); }
export function workspaceRestoreMarker(home: string): string { return join(dirname(home), `.${basename(home)}.studio-restore.json`); }

function present(path: string): boolean {
  try { lstatSync(path); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
}

function noPendingRestore(home: string): void {
  if (present(workspaceRestoreMarker(home))) throw new StudioError({ code: 'WORKSPACE_RESTORE_PENDING', message:
    `上次工作区恢复尚未完成，已阻止启动和普通解锁。请运行 workspace recover-restore --home "${home}" --confirm-recover。` }, 409);
}

function noRecovery(home: string): void {
  if (present(lockPath(home) + '.recovery')) throw new StudioError({ code: 'WORKSPACE_BUSY', message: '工作区正在执行恢复，请等待恢复结束。' }, 409);
}

function readOwner(path: string): Owner {
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 4096) throw invalid('工作区锁不是有效的普通文件，请停服后检查锁文件。');
    const owner = JSON.parse(readFileSync(fd, 'utf8')) as Owner;
    if (owner?.schema !== 'cablesim.studio.workspace-lock/1' || !Number.isSafeInteger(owner.pid) || owner.pid <= 0
        || typeof owner.host !== 'string' || !owner.host || !/^[a-f0-9]{32}$/.test(owner.token)
        || typeof owner.created !== 'string' || !Number.isFinite(Date.parse(owner.created))) {
      throw invalid('工作区锁内容不完整，请停服后检查锁文件。');
    }
    return owner;
  } catch (error) {
    if (error instanceof StudioError) throw error;
    throw invalid(`无法确认工作区锁的持有者，请停服后检查：${path}`);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function acquireWorkspaceLock(input: string): WorkspaceLock {
  const home = workspaceLocation(input);
  noPendingRestore(home);
  noRecovery(home);
  const path = lockPath(home);
  const owner: Owner = { schema: 'cablesim.studio.workspace-lock/1', pid: process.pid, host: hostname(),
    token: randomBytes(16).toString('hex'), created: new Date().toISOString() };
  let fd: number;
  try {
    fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    throw new StudioError({ code: 'WORKSPACE_BUSY', message:
      `工作区已被占用。请先停止使用该目录的 Studio；异常退出后可用 workspace unlock 显式清理已退出进程的锁：${path}` }, 409);
  }
  try {
    writeFileSync(fd, JSON.stringify(owner) + '\n');
    fsyncSync(fd);
    // A recoverer may have entered between our first check and exclusive file creation.
    noRecovery(home);
    noPendingRestore(home);
  } catch (error) {
    closeSync(fd);
    unlinkSync(path);
    throw error;
  }
  closeSync(fd);
  let released = false;
  return { home, path, release() {
    if (released) return;
    const current = readOwner(path);
    if (current.token !== owner.token) throw invalid('工作区锁的持有者已改变，未删除锁文件。');
    unlinkSync(path);
    released = true;
  } };
}

function withRecoveryGuard<T>(home: string, action: () => T): T {
  const path = lockPath(home);
  // Two recoverers must not both approve an old owner and then unlink a newly acquired lock.
  const recovery = path + '.recovery';
  let guard: number;
  try {
    guard = openSync(recovery, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    throw new StudioError({ code: 'WORKSPACE_BUSY', message: `另一个进程正在清理工作区锁；若该清理进程异常退出，请先停服再检查：${recovery}` }, 409);
  }
  try {
    writeFileSync(guard, JSON.stringify({ pid: process.pid, host: hostname(), created: new Date().toISOString() }) + '\n');
    fsyncSync(guard);
    return action();
  } finally {
    closeSync(guard);
    unlinkSync(recovery);
  }
}

function deadOwner(path: string): Owner {
  const owner = readOwner(path);
  if (owner.host !== hostname()) throw invalid('锁属于另一台主机；不能在本机判断它是否已经停服。');
  try {
    process.kill(owner.pid, 0);
    throw new StudioError({ code: 'WORKSPACE_BUSY', message: '锁的持有进程仍在运行，请先正常停止该进程。' }, 409);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
  return owner;
}

function removeOwner(path: string, owner: Owner): void {
  if (readOwner(path).token !== owner.token) throw invalid('检查期间工作区锁已改变，请重试。');
  unlinkSync(path);
}

/** Explicit crash recovery only: never steal an alive, foreign-host, or unidentified owner. */
export function recoverWorkspaceLock(input: string): { home: string; pid: number; created: string } {
  const home = workspaceLocation(input);
  return withRecoveryGuard(home, () => {
    noPendingRestore(home);
    const path = lockPath(home);
    const owner = deadOwner(path);
    removeOwner(path, owner);
    return { home, pid: owner.pid, created: owner.created };
  });
}

/** The explicit interrupted-swap recovery runs while both startup and other recovery are excluded. */
export function recoverWorkspaceSwap<T>(input: string, action: (home: string) => T): T {
  const home = workspaceLocation(input);
  return withRecoveryGuard(home, () => {
    const path = lockPath(home);
    const owner = present(path) ? deadOwner(path) : undefined;
    const result = action(home);
    if (owner) removeOwner(path, owner);
    return result;
  });
}
