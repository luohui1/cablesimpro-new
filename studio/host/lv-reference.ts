import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { int, lit, num, obj, opt, str, union } from '@earendil-works/pi-schema';
import { lvConditionRows, type LvReferenceConditions, type LvReferenceRecord, type LvReferenceResult } from '../shared/lv-reference.ts';
import { StudioError } from './core.ts';
import type { Operation, Studio } from './operations.ts';
import { digest } from './store.ts';

const idPattern = /^lv-[a-f0-9]{16}$/;
const idParameter = obj({ id: str({ pattern: idPattern.source }) });
const conditions = obj({
  installation: union([lit('air'), lit('direct_burial'), lit('buried_duct')]),
  ambient_c: num(), max_conductor_temperature_c: num(), loaded_conductors: int(), circuit_count: int(),
  depth_m: opt(num()), soil_thermal_resistivity_k_m_w: opt(num()),
});
const lookupParameters = obj({ product_id: str({ minLength: 1, maxLength: 160 }), conditions });
const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, item => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[item]!));

function asReport(record: LvReferenceRecord) {
  const r = record.result;
  const rows = [...lvConditionRows(r.conditions), ['厂家与料号', `${r.product.manufacturer} · ${r.product.manufacturer_part_number}`],
    ['额定电压 U₀/U', `${r.product.voltage_u0_v}/${r.product.voltage_u_v} V`],
    ['原始目录', r.source.url], ['目录原栏', r.source.field], ['工况出处', r.source.conditions_section],
    ['厂家声明的依据', r.source.standard_as_cited_by_manufacturer], ['记录标识', record.id],
    ['记录时间', record.created], ['快照摘要', record.digest], ['方法版本', r.method_version]];
  return {
    filename: `${record.id}.html`,
    html: `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>低压目录载流量参考单</title><style>body{font:16px system-ui;margin:3rem auto;max-width:56rem;padding:0 1rem;color:#1e293b}table{border-collapse:collapse;width:100%}th,td{padding:.55rem;border-bottom:1px solid #ddd;overflow-wrap:anywhere;text-align:left}</style><main><h1>低压目录载流量参考单</h1><h2>${esc(r.product.designation)} · ${esc(r.ampacity_a)} A</h2><p>厂家目录原值，非热路直算，不适用于条件不一致或不同型号的工程。</p><table>${rows.map(([label, value]) => `<tr><th scope="row">${esc(label)}</th><td>${esc(value)}</td></tr>`).join('')}</table><h3>适用边界</h3><ul>${r.limitations.map(value => `<li>${esc(value)}</li>`).join('')}</ul></main></html>`,
  };
}

function recordDigest(record: Omit<LvReferenceRecord, 'digest'>) {
  return digest(record);
}

export function lvReferenceOperations(studio: Studio): Operation[] {
  const root = join(studio.home, 'lv-reference');
  const read = (id: string): LvReferenceRecord => {
    if (!idPattern.test(id) || !existsSync(join(root, `${id}.json`)))
      throw new StudioError({ code: 'LV_REFERENCE_UNKNOWN', message: '没有这条低压目录参考记录。' }, 404);
    const data = JSON.parse(readFileSync(join(root, `${id}.json`), 'utf8')) as LvReferenceRecord;
    const { digest: expected, ...record } = data;
    if (record.id !== id || record.schema !== 'cablesim.studio.lv-reference/1' || recordDigest(record) !== expected)
      throw new StudioError({ code: 'LV_REFERENCE_INTEGRITY', message: '低压目录记录摘要不符，已停止读取。' }, 409);
    return data;
  };
  return [
    { id: 'lv.reference.products', tool: 'list_lv_reference_products', title: '低压厂家目录', kind: 'read',
      description: '列出有公开精确料号与敷设条件的 0.6/1 kV 厂家目录。', parameters: obj({}),
      execute: async () => studio.core.call('lv.reference.products', {}) },
    { id: 'lv.reference.preview', tool: 'read_exact_lv_catalogue_ampacity', title: '读取低压厂家目录原值', kind: 'read',
      description: '只读查询指定厂家订货号及完全匹配的目录条件，必须记为厂家参考而非直算。先列目录确认确切料号和工况；不代填用户缺少的工况。不会保存记录。',
      parameters: lookupParameters,
      execute: async (input: { product_id: string; conditions: LvReferenceConditions }) => studio.core.call<LvReferenceResult>('lv.reference.rating', input) },
    { id: 'lv.reference.rating', tool: 'lookup_lv_catalogue_ampacity', title: '保存低压目录参考', kind: 'run', human_only: true,
      description: '只取指定厂商料号在目录原条件下的允许电流，保存出处，不插值或换算。',
      parameters: lookupParameters,
      execute: async (input: { product_id: string; conditions: LvReferenceConditions }) => {
        const result = await studio.core.call<LvReferenceResult>('lv.reference.rating', input);
        const payload: Omit<LvReferenceRecord, 'digest'> = {
          schema: 'cablesim.studio.lv-reference/1', id: 'lv-' + randomBytes(8).toString('hex'), created: new Date().toISOString(), result,
        };
        const record = { ...payload, digest: recordDigest(payload) };
        mkdirSync(root, { recursive: true });
        const path = join(root, `${record.id}.json`);
        writeFileSync(path + '.part', JSON.stringify(record, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
        renameSync(path + '.part', path);
        return record;
      } },
    { id: 'lv.reference.list', tool: 'list_lv_reference_records', title: '低压目录记录', kind: 'read', human_only: true, parameters: obj({}),
      description: '读取已保存的低压目录参考记录。',
      execute: async () => !existsSync(root) ? [] : readdirSync(root)
        .map(name => name.endsWith('.json') ? name.slice(0, -5) : '').filter(id => idPattern.test(id))
        .map(read).sort((a, b) => b.created.localeCompare(a.created)) },
    { id: 'lv.reference.export', tool: 'export_lv_reference_report', title: '导出低压目录参考单', kind: 'read', human_only: true,
      parameters: idParameter, description: '将已保存的厂家目录参考记录导出为 HTML。',
      execute: async ({ id }: { id: string }) => asReport(read(id)) },
  ];
}
