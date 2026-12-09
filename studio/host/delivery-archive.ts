import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { strToU8, zipSync, type Zippable } from 'fflate';
import type { RunRecord, SpecificationReport } from '../shared/types.ts';
import { StudioError } from './core.ts';
import { inputsDigest, type Store } from './store.ts';

const MAX_ITEMS = 20;
const MAX_BYTES = 32 * 1024 * 1024;
export const ARCHIVE_FILENAME = 'cablesim-deliveries.zip';
const SAVE_ID = /^[a-z0-9][a-z0-9-]{2,40}$/;
const SHEET_ID = /^sheet-[0-9a-f]{24}$/;
// A fixed reproducible ZIP timestamp. The manifest and saved records carry the actual provenance.
const ZIP_TIME = new Date(2000, 0, 1);

type Selection = { kind: 'calculation'; project: string; run: string } | { kind: 'specification'; document: string };
const invalid = () => new StudioError({ code: 'ARCHIVE_SELECTION_INVALID', message: '请选择 1–20 份不同的已保存计算书或规格书。' }, 400);
const missing = () => new StudioError({ code: 'ARCHIVE_FILE_MISSING', message: '所选交付物缺少保存文件，未生成压缩包。' }, 404);
const corrupt = () => new StudioError({ code: 'ARCHIVE_FILE_MISMATCH', message: '所选交付物与保存记录不匹配，未生成压缩包。' }, 409);
const tooLarge = () => new StudioError({ code: 'ARCHIVE_TOO_LARGE', message: '所选文件超过 32 MiB。请减少选择数量后再试。' }, 413);

function selected(body: unknown): Selection[] {
  if (body === null || typeof body !== 'object' || !('items' in body) || Object.keys(body).length !== 1) throw invalid();
  const { items } = body;
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_ITEMS) throw invalid();
  const seen = new Set<string>();
  return items.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw invalid();
    let value: Selection;
    if (item.kind === 'calculation' && Object.keys(item).length === 3
        && typeof item.project === 'string' && SAVE_ID.test(item.project)
        && typeof item.run === 'string' && SAVE_ID.test(item.run)) value = { kind: 'calculation', project: item.project, run: item.run };
    else if (item.kind === 'specification' && Object.keys(item).length === 2
        && typeof item.document === 'string' && SHEET_ID.test(item.document)) value = { kind: 'specification', document: item.document };
    else throw invalid();
    const key = JSON.stringify(value);
    if (seen.has(key)) throw invalid();
    seen.add(key);
    return value;
  });
}

function hash(data: Uint8Array) {
  return createHash('sha256').update(data).digest('hex');
}

export function deliveryArchive(store: Store, request: unknown): Uint8Array {
  const items = selected(request);
  const home = realpathSync(store.home);
  const files: Zippable = Object.create(null);
  let used = 0;

  function read(path: string): Buffer {
    let fd: number | undefined;
    try {
      const real = realpathSync(path);
      const within = relative(home, real);
      // Also reject indirect links inside the store. Archive files must be the actual saved paths.
      if (within.startsWith('..' + sep) || within === '..' || real !== path) throw missing();
      fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size === 0) throw missing();
      if (stat.size > MAX_BYTES - used) throw tooLarge();
      const data = Buffer.allocUnsafe(stat.size);
      let count = 0;
      while (count < data.length) {
        const got = readSync(fd, data, count, data.length - count, null);
        if (!got) throw corrupt();
        count += got;
      }
      if (readSync(fd, Buffer.alloc(1), 0, 1, null) !== 0 || fstatSync(fd).mtimeMs !== stat.mtimeMs) throw corrupt();
      used += data.byteLength;
      return data;
    } catch (error) {
      if (error instanceof StudioError) throw error;
      throw missing();
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }

  function add(path: string, bytes: Uint8Array) {
    files[path] = [bytes, { level: 0, mtime: ZIP_TIME }];
    return { path, bytes: bytes.byteLength, sha256: hash(bytes) };
  }

  const entries = items.map(item => {
    if (item.kind === 'calculation') {
      const prefix = `calculations/${item.project}/${item.run}`;
      const folder = join(home, 'projects', item.project);
      const html = read(join(folder, 'reports', item.run + '.html'));
      const record = read(join(folder, 'runs', item.run, 'record.json'));
      // Keep the original JSON bytes, but verify project/run binding and the frozen input digest.
      const checked = (() => {
        try {
          const value = JSON.parse(record.toString('utf-8')) as RunRecord;
          if (value?.schema !== 'cablesim.studio.run/1' || value.id !== item.run || value.project?.id !== item.project
              || !Number.isSafeInteger(value.sequence) || value.sequence < 1 || value.inputs_sha256 !== inputsDigest(value.inputs)) throw corrupt();
          return value;
        } catch { throw corrupt(); }
      })();
      return { ...item, created: checked.created, sequence: checked.sequence, status: checked.status, inputs_sha256: checked.inputs_sha256,
        files: [add(prefix + '/calculation.html', html), add(prefix + '/record.json', record)] };
    }
    const prefix = `specifications/${item.document}`;
    const folder = join(home, 'specifications', item.document);
    const pdf = read(join(folder, 'specification.pdf'));
    const snapshot = read(join(folder, 'snapshot.json'));
    const metadata = read(join(folder, 'record.json'));
    let report: SpecificationReport;
    try { report = JSON.parse(metadata.toString('utf-8')) as SpecificationReport; }
    catch { throw corrupt(); }
    if (report?.id !== item.document || report.sha256 !== hash(pdf) || report.snapshot_sha256 !== hash(snapshot)) throw corrupt();
    return { ...item, created: report.created, spec: report.spec, version: report.version, review: report.review, content_sha256: report.content_sha256,
      files: [add(prefix + '/specification.pdf', pdf), add(prefix + '/snapshot.json', snapshot), add(prefix + '/record.json', metadata)] };
  });
  add('manifest.json', strToU8(JSON.stringify({ schema: 'cablesim.studio.delivery-archive/1', entries }, null, 2) + '\n'));
  return zipSync(files, { level: 0, mtime: ZIP_TIME });
}
