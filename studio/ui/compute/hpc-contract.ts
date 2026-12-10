// Control-plane /v1/hpc/jobs: server remains authoritative for the plugin schemas,
// remote allowlist, plugin seals, reservation, and the Slurm execution receipt.
type JsonRecord = Record<string, unknown>;
export type HpcPlugin = { plugin_id: string; version: string; capabilities: string[] };
export type HpcCatalog = { status: string; plugins: HpcPlugin[] };
export type HpcCase = { case_id: string; input: JsonRecord; parameters?: JsonRecord };
export type HpcJobBody = { plugin_id: string; capability: string; cases: HpcCase[]; timeout_s: number };
export type HpcSubmission = { task_id: string; status: string; reservation_core_hours: string };
const forbidden = new Set(["command", "shell", "script", "executable", "cwd", "remote_path", "ssh_command", "__proto__"]);
const encoder = new TextEncoder();
const record = (v: unknown): v is JsonRecord => typeof v === "object" && v !== null && !Array.isArray(v);
const nonempty = (v: unknown): v is string => typeof v === "string" && v.length > 0;

function validateTree(value: unknown, depth = 0): void {
  if (depth > 64) throw new Error("JSON 嵌套太深。");
  if (typeof value === "number" && !Number.isFinite(value)) throw new Error("JSON 含非有限数值。");
  if (Array.isArray(value)) for (const item of value) validateTree(item, depth + 1);
  if (record(value)) for (const [key, item] of Object.entries(value)) {
    if (forbidden.has(key.toLowerCase())) throw new Error("输入含禁止的执行或路径字段：" + key);
    validateTree(item, depth + 1);
  }
}

export function parseCatalog(data: unknown): HpcCatalog {
  if (!record(data) || !nonempty(data.status) || !Array.isArray(data.plugins)) throw new Error("服务器没有返回有效的超算能力目录。");
  const plugins: HpcPlugin[] = [];
  for (const row of data.plugins) {
    if (!record(row) || !nonempty(row.plugin_id) || !/^[a-z][a-z0-9.-]{1,127}$/.test(row.plugin_id)
        || !nonempty(row.version) || !Array.isArray(row.capabilities)
        || !row.capabilities.every(c => typeof c === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(c)))
      throw new Error("服务器返回的超算能力条目不符合契约。");
    if (plugins.some(p => p.plugin_id === row.plugin_id)) throw new Error("服务器返回了重复的超算插件。");
    plugins.push({ plugin_id: row.plugin_id, version: row.version, capabilities: [...new Set<string>(row.capabilities)] });
  }
  return { status: data.status, plugins };
}

export function prepareJob(catalog: HpcCatalog | undefined, pluginId: string, capability: string, rawCases: string, timeout: string): HpcJobBody {
  if (catalog?.status !== "ready" || !catalog.plugins.find(p => p.plugin_id === pluginId)?.capabilities.includes(capability))
    throw new Error("请选择服务器允许的超算插件和能力。");
  if (!/^\d+$/.test(timeout) || Number(timeout) < 1 || Number(timeout) > 86400)
    throw new Error("超时须为 1–86400 秒的整数。");
  if (encoder.encode(rawCases).byteLength > 2_000_000) throw new Error("输入 JSON 不得超过 2 MB。");
  let data: unknown;
  try { data = JSON.parse(rawCases); } catch { throw new Error("输入不是有效的 JSON。"); }
  if (!Array.isArray(data) || data.length < 1 || data.length > 100) throw new Error("输入须为包含 1–100 个工况的 JSON 数组。");
  validateTree(data);
  const ids = new Set<string>();
  const cases = data.map((row, index): HpcCase => {
    if (!record(row) || Object.keys(row).some(key => !["case_id", "input", "parameters"].includes(key))
        || typeof row.case_id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/.test(row.case_id)
        || !record(row.input) || !Object.keys(row.input).length || (row.parameters !== undefined && !record(row.parameters)))
      throw new Error("第 " + (index + 1) + " 个工况须含有效 case_id、非空 input 对象和可选 parameters 对象。");
    if (ids.has(row.case_id)) throw new Error("工况标识不能重复：" + row.case_id);
    ids.add(row.case_id);
    return { case_id: row.case_id, input: row.input, ...(record(row.parameters) ? { parameters: row.parameters } : {}) };
  });
  return { plugin_id: pluginId, capability, cases, timeout_s: Number(timeout) };
}

// Stable encoding is only for the local retry fingerprint, not for validating a server signature.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (record(value)) return "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
  return JSON.stringify(value);
}

export async function prepareRetryKey(
  store: Pick<Storage, "getItem" | "setItem">, scope: string, job: HpcJobBody,
): Promise<{ storageKey: string; requestKey: string }> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify([scope, canonical(job)])));
  const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  const storageKey = "cablesim.studio.hpc.retry." + hex;
  let requestKey = store.getItem(storageKey);
  if (requestKey === null) {
    requestKey = crypto.randomUUID();
    store.setItem(storageKey, requestKey);
  }
  if (!/^[0-9a-f-]{36}$/i.test(requestKey)) throw new Error("无法确认已有提交记录，请先核对任务列表。");
  return { storageKey, requestKey };
}

export function parseSubmission(data: unknown): HpcSubmission {
  if (!record(data) || !nonempty(data.task_id) || !nonempty(data.status)
      || typeof data.reservation_core_hours !== "string" || !/^\d+(?:\.\d+)?$/.test(data.reservation_core_hours))
    throw new Error("未收到完整的提交回执。请先刷新任务记录；重试会沿用此工况的提交标识。");
  return { task_id: data.task_id, status: data.status, reservation_core_hours: data.reservation_core_hours };
}

export function slurmReceipt(result: unknown): { runId: string; caseCount: number; requestSha: string } | null {
  if (!record(result) || !nonempty(result.run_id) || !nonempty(result.request_sha256) || !/^[a-fA-F0-9]{64}$/.test(result.request_sha256)
      || !Array.isArray(result.cases) || !result.cases.every(c => record(c) && nonempty(c.case_id) && nonempty(c.status))
      || !record(result.environment) || !record(result.environment.remote_execution)
      || result.environment.remote_execution.backend !== "slurm") return null;
  return { runId: result.run_id, caseCount: result.cases.length, requestSha: result.request_sha256 };
}

export type PlannedFile = { pluginId: string; capability: string; version: string; cases: HpcCase[]; source: 'studio-plan' | 'legacy-snapshot' };
const archiveBindings = new Set([
  'external_loss_artifact', 'external_loss_reference', 'native_artifact_reference', 'native_artifact',
  'artifact_refs', 'reuse_artifacts', '_artifact_reuse_sha256',
]);

function needsArchivedArtifacts(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(needsArchivedArtifacts);
  if (!record(value)) return false;
  return Object.entries(value).some(([key, item]) =>
    (archiveBindings.has(key) || /(?:_artifact_reference|_artifact_sha256|_artifact_ref)$/.test(key)) && item != null
    || needsArchivedArtifacts(item));
}

function sameMethod(one: JsonRecord, two: JsonRecord): boolean {
  return ['plugin_id', 'capability', 'version', 'release_digest'].every(key => one[key] === two[key]);
}

/** Convert inputs only. No stored execution status/output becomes a new cloud result.
 * Full old run envelopes may be read to locate their input snapshot; we do not interpret output.
 */
export function parsePlannedFile(catalog: HpcCatalog | undefined, raw: string, timeout: string): PlannedFile {
  if (encoder.encode(raw).byteLength > 2_000_000) throw new Error("上传文件不得超过 2 MB。");
  let data: unknown;
  try { data = JSON.parse(raw); } catch { throw new Error("计划文件不是有效的 JSON。"); }
  if (!record(data)) throw new Error("文件须为含方法版本的超算计划或旧版运行输入快照。");
  let source: PlannedFile['source'];
  let method: JsonRecord;
  let cases: unknown;
  if (data.schema === 'cablesim.studio.hpc-plan/1') {
    source = 'studio-plan';
    if (!record(data.method)) throw new Error("超算计划缺少已声明的方法。");
    method = data.method;
    cases = data.cases;
  } else {
    source = 'legacy-snapshot';
    if ('integrity' in data && data.integrity !== 'verified') throw new Error("旧版标记此运行输入完整性未验证。");
    const snapshot = record(data.snapshot) ? data.snapshot : data;
    const definition = snapshot.definition;
    if (!record(definition) || !record(definition.method) || !record(snapshot.lock) || !record(snapshot.lock.method)
        || !nonempty(definition.method.release_digest) || !sameMethod(definition.method, snapshot.lock.method))
      throw new Error("旧版输入快照必须包含一致的冻结方法和方法锁。");
    if (!Array.isArray(definition.crosschecks) || definition.crosschecks.length
        || definition.verification || snapshot.automatic_convergence || !record(definition.driver))
      throw new Error("多方法、自动收敛或独立核验计划不能作为单方法超算作业迁移。");
    method = definition.method;
    cases = snapshot.cases;
    const selected = definition.driver.kind === 'batch' ? definition.driver.selected_case_ids : null;
    if (selected != null) {
      if (!Array.isArray(selected) || !selected.length || new Set(selected).size !== selected.length
          || !Array.isArray(cases) || !selected.every(id => typeof id === 'string'
            && cases instanceof Array && cases.some(row => record(row) && row.case_id === id)))
        throw new Error("旧版计划的已选工况标识与快照不一致。");
      cases = cases.filter(row => record(row) && selected.includes(row.case_id));
    }
  }
  const { plugin_id: pluginId, capability, version } = method;
  if (typeof pluginId !== 'string' || typeof capability !== 'string' || !nonempty(version)
      || catalog?.plugins.find(plugin => plugin.plugin_id === pluginId)?.version !== version)
    throw new Error("服务器授权目录与文件所声明的插件版本不一致。");
  if (!Array.isArray(cases)) throw new Error("文件没有计划工况数组。");
  validateTree(cases);
  if (cases.some(row => record(row) && (row.preflight_error || row.method || row.status || row.artifacts || needsArchivedArtifacts(row.input) || needsArchivedArtifacts(row.parameters))))
    throw new Error("不能导入失败预检、结果、混合方法或依赖旧工件的工况；须在新工程重新准备。");
  const prepared = prepareJob(catalog, pluginId, capability, JSON.stringify(cases), timeout);
  return { pluginId, capability, version, cases: prepared.cases, source };
}
