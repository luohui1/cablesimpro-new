import { createHash } from 'node:crypto';
import { strToU8, zipSync, type Zippable } from 'fflate';
import type { RunRecord } from '../shared/types.ts';
import { type Core, StudioError } from './core.ts';
import { renderReport } from './report.ts';
import { inputsDigest } from './store.ts';

const TYPES = {
  pdf: 'application/pdf',
  csv: 'text/csv;charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  zip: 'application/zip',
} as const;
export type CalculationFormat = keyof typeof TYPES;
export interface CalculationMetadata { organization?: string; document_number?: string; revision?: string }
const formats = ['pdf', 'csv', 'xlsx'] as const;
const MAX_BYTES = 16 * 1024 * 1024;
const date = new Date(2000, 0, 1);
const large = () => new StudioError({ code: 'REPORT_EXPORT_TOO_LARGE', message: '交付物超过 16 MiB，未生成下载。' }, 413);

export async function calculationDownload(core: Core, run: RunRecord, format: CalculationFormat, metadata?: CalculationMetadata) {
  if (!run.inputs?.cable || !run.inputs?.conditions || !run.inputs?.installation || !run.inputs?.method
      || run.inputs_sha256 !== inputsDigest(run.inputs)) {
    throw new StudioError({ code: 'REPORT_TRACE_MISMATCH', message: '保存运行输入与其摘要不一致，不能生成交付物。' }, 409);
  }
  const requested = format === 'zip' ? formats : [format] as const;
  const record = JSON.stringify(run);
  if (Buffer.byteLength(record) > MAX_BYTES) throw large();
  const rendered = await core.call<Record<string, string>>('report.download', { record: run, formats: requested, ...(metadata ? { metadata } : {}) });
  let total = 0;
  const get = (ext: string): Buffer => {
    const encoded = rendered[ext];
    if (typeof encoded !== 'string' || !encoded.length || encoded.length > Math.ceil(MAX_BYTES * 4 / 3) + 4) throw large();
    const bytes = Buffer.from(encoded, 'base64');
    total += bytes.byteLength;
    if (total > MAX_BYTES) throw large();
    return bytes;
  };
  let data: Uint8Array;
  if (format !== 'zip') data = get(format);
  else {
    const entries: [string, Uint8Array][] = [
      ['calculation.html', strToU8(renderReport(run))],
      ['record.json', strToU8(record + '\n')],
      ...formats.map((ext): [string, Uint8Array] => ['calculation.' + ext, get(ext)]),
    ];
    if (entries.reduce((bytes, [, part]) => bytes + part.byteLength, 0) > MAX_BYTES) throw large();
    const manifest = {
      schema: 'cablesim.studio.calculation-delivery/1', project: run.project.id, run: run.id,
      request_sha256: run.request_sha256, inputs_sha256: run.inputs_sha256,
      ...(metadata ? { pdf_draft_metadata: metadata } : {}),
      files: entries.map(([path, bytes]) => ({ path, bytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') })),
    };
    const files: Zippable = Object.create(null);
    for (const [path, bytes] of entries) files[path] = [bytes, { mtime: date }];
    files['manifest.json'] = [strToU8(JSON.stringify(manifest, null, 2) + '\n'), { mtime: date }];
    data = zipSync(files, { level: 3, mtime: date });
    if (data.byteLength > MAX_BYTES) throw large();
  }
  return { filename: 'calculation-' + run.id + '.' + format, mime: TYPES[format], content_base64: Buffer.from(data).toString('base64') };
}
