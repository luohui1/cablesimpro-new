import { parseFemRatingImport } from '../../shared/fem-rating-import.ts';

// This JSON is a convenience export, not the original Slurm gzip or a signed proof.
export const receiptSizeLimit = 8 * 1024 * 1024;
const SHA256 = /^[a-f0-9]{64}$/i;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const artifactName = 'x-cablesim.emergency-input';
type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : undefined;
const text = (value: unknown, limit = 512) => typeof value === 'string' && value.length <= limit ? value : '';
const hex = (value: unknown) => typeof value === 'string' && SHA256.test(value) ? value.toLowerCase() : '';

type Scalar = { key: string; entity: string; value: number | string | null; unit: string; status: string };
export type RemoteCase = {
  id: string; status: string; scalars: Scalar[]; totalScalars: number; summary: string;
  fem?: { artifact: RecordValue; artifactDigest: string; periodic: boolean; periodicNote: string };
};
export type RemoteReceipt = {
  task: string; run: string; plugin: string; version: string; capability: string; methodVersion: string;
  requestDigest: string; planDigest: string; runtimeDigest: string; resultDigest: string;
  job: string; array: boolean; cases: RemoteCase[];
};

function invalid(detail: string): never { throw new Error(detail); }

export function parseRemoteReceipt(raw: string): RemoteReceipt {
  if (new TextEncoder().encode(raw).byteLength > receiptSizeLimit) invalid('回执 JSON 不得超过 8 MiB。');
  let parsed: unknown;
  try { parsed = JSON.parse(raw.replace(/^\uFEFF/, '')); }
  catch { invalid('无法解析回执 JSON。'); }
  const outer = record(parsed);
  const result = record(outer?.result);
  const remote = record(record(result?.environment)?.remote_execution);
  const task = text(outer?.task_id), run = text(result?.run_id), plugin = text(result?.plugin_id), capability = text(result?.capability);
  const version = text(result?.plugin_version), methodVersion = text(result?.method_version), job = text(remote?.job_id);
  const requestDigest = hex(result?.request_sha256), planDigest = hex(remote?.plan_sha256), runtimeDigest = hex(remote?.runtime_sha256);
  const resultDigest = hex(remote?.result_sha256), byCase = record(remote?.result_sha256_by_case);
  if (!result || remote?.backend !== 'slurm' || ![task, run, plugin, capability, job].every(id => SAFE_ID.test(id))
      || !version || !methodVersion || !requestDigest || !planDigest || !runtimeDigest || (!resultDigest && !byCase)) {
    invalid('回执缺少 Slurm 任务、方法或冻结请求摘要；未导入。');
  }
  if (outer?.external_id && outer.external_id !== job) invalid('外部作业号与回执不一致。');
  const caseRows = result.cases;
  if (!Array.isArray(caseRows) || caseRows.length === 0 || caseRows.length > 100) invalid('回执必须包含 1–100 个工况。');

  const ids = new Set<string>();
  const cases = caseRows.map((rawCase): RemoteCase => {
    const item = record(rawCase);
    const id = text(item?.case_id), status = text(item?.status, 64);
    if (!item || !SAFE_ID.test(id) || !status || ids.has(id)) invalid('工况标识无效或重复。');
    ids.add(id);
    if (byCase && (Object.hasOwn(byCase, id) ? !hex(byCase[id]) : status === 'succeeded')) invalid('数组工况结果摘要缺失或无效。');
    const scalars: Scalar[] = [];
    const values = Array.isArray(item.results) ? item.results : [];
    for (const rawRow of values.slice(0, 200)) {
      const row = record(rawRow);
      if (!row) continue;
      const value = typeof row.value === 'number' && Number.isFinite(row.value) ? row.value : text(row.value, 180) || null;
      const key = text(row.key, 180);
      if (key) scalars.push({ key, entity: text(row.entity, 180), value, unit: text(row.unit, 48), status: text(row.status, 64) });
    }
    let summary = text(record(item.error)?.message) || text(record(item.error)?.code);
    let fem: RemoteCase['fem'];
    const artifact = record(record(item.artifacts)?.[artifactName]);
    const artifactDigest = hex(record(item.artifact_digests)?.[artifactName]);
    if (artifact && status === 'succeeded' && plugin === 'cablesim.simulation') {
      if (!artifactDigest) summary ||= '发现 FEM 响应工件，但没有声明的工件摘要，不能提取。';
      else {
        try {
          const candidate = JSON.stringify({ [artifactName]: artifact });
          parseFemRatingImport(candidate, 'emergency');
          let periodic = false, periodicNote = '';
          try { parseFemRatingImport(candidate, 'periodic'); periodic = true; }
          catch (error) { periodicNote = error instanceof Error ? error.message : '周期输入不满足接口条件。'; }
          fem = { artifact, artifactDigest, periodic, periodicNote };
        } catch (error) { summary ||= error instanceof Error ? error.message : 'FEM 响应工件无法解析。'; }
      }
    }
    return { id, status, scalars, totalScalars: values.length, summary, fem };
  });
  if (byCase && Object.keys(byCase).some(id => !ids.has(id))) invalid('数组摘要中存在不属于本回执的工况。');
  return { task, run, plugin, version, capability, methodVersion, requestDigest, planDigest, runtimeDigest, resultDigest, job, array: !!byCase, cases };
}

export async function readRemoteReceipt(file: Blob): Promise<{ receipt: RemoteReceipt; fileDigest: string }> {
  if (file.size > receiptSizeLimit) invalid('回执 JSON 不得超过 8 MiB。');
  const bytes = await file.arrayBuffer();
  let raw: string;
  try { raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { invalid('回执应为 UTF-8 JSON。'); }
  const receipt = parseRemoteReceipt(raw);
  const fileDigest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('');
  return { receipt, fileDigest };
}

export function exportResponse(receipt: RemoteReceipt, item: RemoteCase): string | null {
  if (!item.fem) return null;
  return JSON.stringify({
    [artifactName]: item.fem.artifact,
    source_receipt: { task_id: receipt.task, run_id: receipt.run, job_id: receipt.job, case_id: item.id,
      request_sha256: receipt.requestDigest, declared_artifact_sha256: item.fem.artifactDigest,
      unverified_local_receipt: true },
  }, null, 2);
}
