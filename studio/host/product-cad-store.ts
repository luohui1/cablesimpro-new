// The exact CAD delivered for a saved version. Reads never call the geometry worker.
import { createHash, randomBytes } from 'node:crypto';
import { constants, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ProductCad } from '../shared/cad.ts';
import type { SpecView } from '../shared/types.ts';
import { StudioError } from './core.ts';

const SPEC = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const SHA = /^[a-f0-9]{64}$/;
const FILE = /^[a-f0-9]{64}\.cad$/;
const SCHEMA = 'cablesim.studio.product-cad/1';
const MAX_BYTES = 256 * 1024 * 1024;
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';
const damaged = () => new StudioError({ code: 'CAD_ARTIFACT_INVALID', message: '本机 CAD 工件损坏或与规格版本不符。未重新生成或替换原工件。' }, 409);
const positive = (value: number) => Number.isFinite(value) && value > 0;

export function validateCadSelection(spec: string, version: number, artifact?: string): void {
  if (typeof spec !== 'string' || !SPEC.test(spec) || !Number.isSafeInteger(version) || version < 1 || (artifact !== undefined && !SHA.test(artifact))) {
    throw new StudioError({ code: 'CAD_SELECTION_INVALID', message: 'CAD 请求需要有效的规格标识、版本号和可选的工件 SHA-256。' }, 400);
  }
}

function valid(cad: ProductCad, selected: SpecView, artifact: string): boolean {
  // The sealed runner supplies the canonical native artifact digest; the archive independently hashes its exact bytes.
  const model = cad?.model;
  return cad?.spec === selected.spec.id && cad.version === selected.version.number && cad.content_sha256 === selected.version.content_sha256
    && SHA.test(cad.content_sha256) && SHA.test(artifact) && cad.artifact_sha256 === artifact
    && cad.method?.plugin_id === 'cablesim.cable-geometry' && typeof cad.method.plugin_version === 'string' && typeof cad.method.method_version === 'string'
    && SHA.test(cad.method.manifest_sha256) && SHA.test(cad.method.request_sha256) && Array.isArray(cad.warnings)
    && model?.schema === 'cablesim.cad-model/1' && model.axis === '+Z' && model.step_unit === 'mm' && model.geometry_unit === 'm'
    && SHA.test(model.input_sha256) && positive(model.length_m) && positive(model.outer_diameter_m)
    && typeof model.step_text === 'string' && model.step_text.startsWith('ISO-10303-21;') && /END-ISO-10303-21;\s*$/.test(model.step_text)
    && Array.isArray(model.layers) && model.layers.length > 0 && model.layers.length <= 128
    && model.layers.every(layer => layer?.display_mesh?.schema === 'cablesim.display-mesh/1' && layer.display_mesh.unit === 'mm'
      && layer.display_mesh.byte_order === 'little' && Array.isArray(layer.display_mesh.prototypes) && layer.display_mesh.prototypes.length > 0);
}

function safeDirectory(path: string, create: boolean): boolean {
  if (create) {
    try { mkdirSync(path, { mode: 0o700 }); }
    catch (error) { if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') throw error; }
  }
  try { if (!lstatSync(path).isDirectory()) throw damaged(); }
  catch (error) { if (!create && missing(error)) return false; throw error; }
  return true;
}

function readArchive(path: string, selected: SpecView, artifact: string): ProductCad | null {
  try {
    const info = lstatSync(path);
    if (!info.isFile() || info.size > MAX_BYTES) throw damaged();
    const data = readFileSync(path, { flag: constants.O_RDONLY | constants.O_NOFOLLOW });
    if (data.length > MAX_BYTES) throw damaged();
    const end = data.indexOf(10);
    if (end < 1 || end > 512) throw damaged();
    const header = JSON.parse(data.subarray(0, end).toString('utf8'));
    const payload = data.subarray(end + 1);
    if (header?.schema !== SCHEMA || header.payload_sha256 !== digest(payload)) throw damaged();
    const cad = JSON.parse(payload.toString('utf8')) as ProductCad;
    if (!valid(cad, selected, artifact)) throw damaged();
    return cad;
  } catch (error) {
    if (missing(error)) return null;
    if (error instanceof StudioError) throw error;
    throw damaged();
  }
}

export class ProductCadStore {
  constructor(privateHome: string) { this.home = privateHome; }
  private readonly home: string;

  private versionPath(selected: SpecView, create: boolean): string | null {
    validateCadSelection(selected.spec.id, selected.version.number);
    // Hashing the approved spec ID keeps filesystem segments safe (including Windows device names).
    let path = this.home;
    for (const part of ['cad-products', digest(selected.spec.id), String(selected.version.number)]) {
      path = join(path, part);
      if (!safeDirectory(path, create)) return null;
    }
    return path;
  }

  read(selected: SpecView, artifact?: string): ProductCad | null {
    validateCadSelection(selected.spec.id, selected.version.number, artifact);
    const dir = this.versionPath(selected, false);
    if (!dir) return null;
    if (artifact !== undefined) return readArchive(join(dir, artifact + '.cad'), selected, artifact);
    // No mutable latest pointer: files only appear via atomic publication. Usually there is one snapshot.
    const candidates = readdirSync(dir).filter(name => FILE.test(name))
      .map(name => ({ name, time: lstatSync(join(dir, name)).mtimeMs }))
      .sort((a, b) => b.time - a.time || b.name.localeCompare(a.name));
    const latest = candidates[0]?.name;
    return latest ? readArchive(join(dir, latest), selected, latest.slice(0, -4)) : null;
  }

  save(selected: SpecView, cad: ProductCad): ProductCad {
    const artifact = cad.artifact_sha256;
    if (!valid(cad, selected, artifact)) throw damaged();
    const dir = this.versionPath(selected, true)!;
    const path = join(dir, artifact + '.cad');
    const existing = readArchive(path, selected, artifact);
    if (existing) return existing;
    const payload = JSON.stringify(cad);
    const header = JSON.stringify({ schema: SCHEMA, payload_sha256: digest(payload) }) + '\n';
    if (Buffer.byteLength(header) + Buffer.byteLength(payload) > MAX_BYTES) {
      throw new StudioError({ code: 'CAD_ARTIFACT_TOO_LARGE', message: 'CAD 工件超过本机归档大小限制，未保存。' });
    }
    const draft = join(dir, '.stage-' + randomBytes(12).toString('hex'));
    try {
      writeFileSync(draft, header + payload, { flag: 'wx', mode: 0o600, flush: true });
      // Hard-link publication is atomic and cannot replace a snapshot published by another host process.
      try { linkSync(draft, path); }
      catch (error) {
        if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') throw error;
        const winner = readArchive(path, selected, artifact);
        if (!winner) throw damaged();
        return winner;
      }
      return cad;
    } finally {
      try { unlinkSync(draft); }
      catch (error) { if (!missing(error)) throw error; }
    }
  }
}
