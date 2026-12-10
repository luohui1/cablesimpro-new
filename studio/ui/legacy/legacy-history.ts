export const LEGACY_HISTORY_TABLES = {
  workspaces: '工程', studies: '研究', study_runs: '研究运行', deliveries: '旧交付',
  type_series: '产品系列', type_series_specs: '产品规格', dataset_runs: '批量计算',
} as const;
export const LEGACY_HISTORY_MAX_BYTES = 12 * 1024 * 1024;
type Table = keyof typeof LEGACY_HISTORY_TABLES;
export type LegacyRow = Record<string, unknown> & { id: string };
export type LegacyHistory = { table: Table; database_sha256: string; offset: number | null; total: number; records: LegacyRow[] };

function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export function parseLegacyHistory(raw: string): LegacyHistory {
  if (raw.length > LEGACY_HISTORY_MAX_BYTES) throw new Error('旧记录文件过大，请缩小分页或在归档工具中查看。');
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error('旧记录文件不是有效 JSON。'); }
  if (!object(value) || value.schema !== 'cablesim.studio.legacy-history-view/1' || value.native_studio_import !== false
      || typeof value.table !== 'string' || !Object.hasOwn(LEGACY_HISTORY_TABLES, value.table)
      || typeof value.database_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.database_sha256)
      || !Number.isSafeInteger(value.total) || (value.total as number) < 0
      || (value.offset !== null && (!Number.isSafeInteger(value.offset) || (value.offset as number) < 0))
      || !Array.isArray(value.records) || value.records.length > 100 || value.records.length > (value.total as number)
      || value.records.some(row => !object(row) || typeof row.id !== 'string' || !row.id.trim() || row.id.length > 1024)
      || new Set(value.records.map(row => row.id)).size !== value.records.length) {
    throw new Error('只接受旧版归档工具输出的历史记录 JSON，不能直接打开 SQLite 文件。');
  }
  return { table: value.table as Table, database_sha256: value.database_sha256,
    total: value.total as number, offset: value.offset as number | null, records: value.records as LegacyRow[] };
}
