// Deep links carry only opaque identifiers and a revision. Prompt presets are local UI text, not serialized engineering data.
import type { AgentProjectScope } from '@shared/types';

export const PROJECT_TASKS = {
  inspect: { label: '核对工程上下文', hint: '查看输入、证据与适用范围', icon: 'module/standard-check',
    prompt: '请核对当前工程。如果上下文指定了一条运行记录，请解释该记录的结论、口径、先到温限的电缆和适用边界；如果没有记录，请列出运行校核前需要核对的项目。区分历史与当前输入。不要修改工程，不要启动计算。' },
  preflight: { label: '校核前检查', hint: '检查已保存输入及所选方法的适用范围', icon: 'module/standard-check',
    prompt: '请对当前工程做校核前检查：核对已保存输入和计算方法的适用范围，指出阻塞项的位置与限制。只预检，不修改工程、不启动求解。' },
  rate: { label: '校核当前输入', hint: '使用本机求解器，显示保存的结果', icon: 'calc/ampacity',
    prompt: '请校核当前项目的已保存输入。先检查计算方法和输入是否适用；不修改工程参数。使用本机求解器，成功后展示保存的运行记录、允许电流、先到温限的电缆和方法限制。' },
  compare: { label: '比较两条记录', hint: '列出现有候选，区分条件与结果', icon: 'action/history',
    prompt: '请比较本工程的两条已保存校核记录。若上下文指定了运行记录，优先用它作为第一条；先列出可比较的候选及编号，不替我任意选另一条。确认编号后用本机工具比较，区分输入、方法与结果，不修改或重算。' },
  edit: { label: '提出条件修改', hint: '先确认目标值，再审阅变更', icon: 'agent/proposal',
    prompt: '请阅读当前工程的输入，帮我提出一项条件修改。先问我要改哪一项以及目标数值和单位；不要自拟新值。得到明确输入后生成提案，列出原值、新值和影响，等待我审批。' },
} satisfies Record<string, { label: string; hint: string; icon: string; prompt: string }>;

export type ProjectTask = keyof typeof PROJECT_TASKS;
export type CadDraftSource = { spec: string; version: number };
export type AgentSearch = {
  project?: string; revision?: number; run?: string; task?: ProjectTask;
  spec?: string; version?: number; cad?: true; cadInvalid?: true;
};

function isTask(value: unknown): value is ProjectTask {
  return value === 'inspect' || value === 'preflight' || value === 'rate' || value === 'compare' || value === 'edit';
}

const isId = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);

const isSpecId = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(value);
const wholeNumber = (value: unknown): number => typeof value === 'number' ? value
  : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;

export function validateAgentSearch(search: Record<string, unknown>): AgentSearch {
  if (search.cad !== undefined || search.spec !== undefined || search.version !== undefined) {
    const version = wholeNumber(search.version);
    const conflicting = search.project !== undefined || search.revision !== undefined || search.run !== undefined || search.task !== undefined;
    if (conflicting || !(search.cad === true || search.cad === 'true') || !isSpecId(search.spec) || !Number.isSafeInteger(version) || version < 1) {
      return { cadInvalid: true };
    }
    return { spec: search.spec, version, cad: true };
  }
  const revision = typeof search.revision === 'number' ? search.revision
    : typeof search.revision === 'string' && /^\d+$/.test(search.revision) ? Number(search.revision) : NaN;
  if (!isId(search.project) || !Number.isSafeInteger(revision) || revision < 0) return {};
  return { project: search.project, revision, ...(isId(search.run) ? { run: search.run } : {}),
    ...(isTask(search.task) ? { task: search.task } : {}) };
}

export function projectScope(search: AgentSearch): AgentProjectScope | undefined {
  if (!search.project || search.revision === undefined) return undefined;
  return { projectId: search.project, expectedRevision: search.revision, ...(search.run ? { runId: search.run } : {}) };
}


export function cadDraftSource(search: AgentSearch): CadDraftSource | undefined {
  if (search.cad !== true || search.cadInvalid || search.spec === undefined || search.version === undefined) return undefined;
  return { spec: search.spec, version: search.version };
}

export function cadDraftPrompt(source: CadDraftSource): string {
  return [
    '请用本机 build_geometry 工具生成真实 CAD 实体，显示三维结果卡和原始 STEP 入口。',
    `固定保存版本：build_geometry(${JSON.stringify(source)})。`,
    '只使用此型号 ID 和此版本；若该版本或几何输入不可用，请说明具体原因并停止，不改用最新版、不画替代模型、不修改型号、不跑热算。',
  ].join('\n');
}
