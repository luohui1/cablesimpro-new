import { parseArgs } from 'node:util';
import { StudioError } from '../host/core.ts';
import { recoverWorkspaceLock } from '../host/workspace-lock.ts';
import { recoverWorkspaceRestore, restoreWorkspace, snapshotWorkspace, verifyWorkspaceSnapshot } from '../host/workspace-snapshot.ts';

const USAGE = `Studio 工作区维护（请先停止所有使用该工作区的进程）

  node scripts/workspace.ts snapshot --home PATH --output NEW_DIRECTORY
  node scripts/workspace.ts verify --source SNAPSHOT_DIRECTORY [--sha256 SHA256]
  node scripts/workspace.ts restore --home PATH --source SNAPSHOT_DIRECTORY --sha256 SHA256 [--confirm-replace]
  node scripts/workspace.ts recover-restore --home PATH --confirm-recover
  node scripts/workspace.ts unlock --home PATH --confirm-unlock

快照是 manifest.json 与 data/ 组成的目录。请另存输出的 SHA-256；恢复时必须提供。
恢复保留原工作区到同级 before-restore 目录。中断后用 recover-restore 显式恢复；状态不明确时保留全部目录。
unlock 只清理本机已退出进程的锁，不能跳过未完成的恢复。`;

async function main(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    home: { type: 'string' }, output: { type: 'string' }, source: { type: 'string' }, sha256: { type: 'string' },
    'confirm-replace': { type: 'boolean' }, 'confirm-unlock': { type: 'boolean' }, 'confirm-recover': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) { console.log(USAGE); return; }
  if (positionals.length !== 1) throw new Error(USAGE);
  const command = positionals[0];
  const allowed: Record<string, string[]> = {
    snapshot: ['home', 'output'], verify: ['source', 'sha256'], restore: ['home', 'source', 'sha256', 'confirm-replace'],
    'recover-restore': ['home', 'confirm-recover'], unlock: ['home', 'confirm-unlock'],
  };
  if (!allowed[command] || Object.keys(values).some(key => !allowed[command].includes(key))) throw new Error(USAGE);
  const required = (key: 'home' | 'output' | 'source' | 'sha256'): string => {
    const value = values[key];
    if (!value?.trim()) throw new Error(`缺少 --${key}\n\n${USAGE}`);
    return value;
  };
  let result: unknown;
  if (command === 'snapshot') result = await snapshotWorkspace(required('home'), required('output'));
  else if (command === 'verify') result = verifyWorkspaceSnapshot(required('source'), values.sha256);
  else if (command === 'restore') result = await restoreWorkspace(required('home'), required('source'), required('sha256'), { confirmReplace: values['confirm-replace'] });
  else if (command === 'recover-restore') {
    if (!values['confirm-recover']) throw new Error('中断恢复必须先确认所有 Studio 进程已停止，再传入 --confirm-recover。');
    result = recoverWorkspaceRestore(required('home'));
  }
  else {
    if (!values['confirm-unlock']) throw new Error('清理锁必须先确认所有 Studio 进程已停止，再传入 --confirm-unlock。');
    result = recoverWorkspaceLock(required('home'));
  }
  console.log(JSON.stringify(result, null, 2));
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error instanceof StudioError ? `${error.code}: ${error.message}` : error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
