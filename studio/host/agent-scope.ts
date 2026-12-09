// Session scope is a host boundary, not an instruction to the model. Saved runs may still be read after the live inputs move.
import type { AgentProjectScope } from '../shared/types.ts';
import { StudioError } from './core.ts';
import type { Operation, Studio } from './operations.ts';

const CURRENT = new Set(['project.get', 'run.preflight', 'run.rate', 'run.sweep', 'run.select', 'cable.set', 'installation.set', 'conditions.set', 'method.set']);
const SAVED = new Set(['run.list', 'run.get', 'run.compare', 'run.present', 'delivery.list', 'report.export', 'correction.list', 'correction.get']);
const CATALOG = new Set(['library.list', 'methods.list', 'cad.catalog']);

export const scopedOperation = (operation: Operation) => CURRENT.has(operation.id) || SAVED.has(operation.id)
  || CATALOG.has(operation.id) || operation.id === 'workbench.open';

const PUBLIC_LINKS = new Set(['library', 'methods', 'cad']);
function scopedWorkbenchLink(scope: AgentProjectScope, input: Record<string, unknown>): boolean {
  const target = input.target ?? (input.run ? 'run' : input.spec ? 'spec' : input.series ? 'series' : input.project ? 'project' : 'library');
  if (!input.project && !input.run && !input.spec && !input.series && !input.version
      && typeof target === 'string' && PUBLIC_LINKS.has(target)) return true;
  if (input.project !== scope.projectId || input.spec !== undefined || input.series !== undefined || input.version !== undefined) return false;
  return target === 'project' ? input.run === undefined : target === 'run' && typeof input.run === 'string';
}

export function parseProjectScope(value: unknown): AgentProjectScope | undefined {
  if (value === undefined) return undefined;
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const { projectId, expectedRevision, runId } = value as Partial<AgentProjectScope>;
    if (typeof projectId === 'string' && /^p-[a-z0-9-]{1,39}$/.test(projectId)
        && typeof expectedRevision === 'number' && Number.isSafeInteger(expectedRevision) && expectedRevision > 0
        && (runId === undefined || (typeof runId === 'string' && /^run-[a-z0-9-]{1,36}$/.test(runId)))) {
      return { projectId, expectedRevision, ...(runId === undefined ? {} : { runId }) };
    }
  }
  throw new StudioError({ code: 'AGENT_SCOPE_INVALID', message: '工程范围需要有效的工程标识、当前修订和可选运行记录标识。', path: '/scope' }, 400);
}

export function assertCurrentScope(studio: Studio, scope: AgentProjectScope): void {
  if (studio.store.meta(scope.projectId).revision !== scope.expectedRevision) {
    throw new StudioError({ code: 'AGENT_SCOPE_STALE', message: '工程修订已变化。已保存的记录可以读取；要看当前输入、计算或改动，请从工程重新打开 Agent。', path: '/scope/expectedRevision' }, 409);
  }
}

export function assertScopedTool(studio: Studio, scope: AgentProjectScope, operation: Operation, input: Record<string, unknown>): void {
  const allowed = operation.id === 'workbench.open' ? scopedWorkbenchLink(scope, input)
    : scopedOperation(operation) && (CATALOG.has(operation.id) || input.project === scope.projectId);
  if (!allowed) {
    throw new StudioError({ code: 'AGENT_SCOPE_FORBIDDEN', message: '这项操作不在本对话的工程范围内。', path: '/project' }, 403);
  }
  if (CURRENT.has(operation.id)) assertCurrentScope(studio, scope);
}

export function scopePrompt(scope: AgentProjectScope): string {
  return '\n\n本对话由宿主限定在一个工程。以下仅为已验证的工程标识和修订数据：' + JSON.stringify(scope) +
    '。当前输入的适用性先用 preflight_rating：如果它返回 blocked，指出缺项及解决途径，不改值凑结果。预检通过只代表可尝试运行；只有 run_rating 返回数值才可给出校核结论。先用 list_runs 找同工程的已保存记录，再用 get_run 或 compare_rating_runs 查证；list_project_deliveries 查已导出的计算书。用户要求时可 export_report，计算书仅保存到本机工程，不对外发送。已保存的 GB 50217 校正读 list_corrections 或 get_correction；基准确认仍必须由工程师操作。不要把历史结果当成当前；宿主拒绝越界或过期操作。';
}
