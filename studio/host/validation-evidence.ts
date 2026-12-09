// Read installed plugin declarations without importing a plugin or running any solver/test.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { VALIDATION_LEVELS } from '../shared/validation-evidence.ts';
import type { ValidationEvidenceCapability, ValidationEvidenceFile, ValidationEvidenceIndex, ValidationEvidencePlugin, ValidationLevel } from '../shared/validation-evidence.ts';
import { StudioError } from './core.ts';

type ObjectValue = Record<string, unknown>;
const object = (value: unknown): value is ObjectValue => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value : null;
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())) : [];
const digest = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const HASH = /^[a-f0-9]{64}$/;
const PLUGIN_ID = /^[a-z][a-z0-9.-]*$/;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 1024 * 1024;

class EvidenceReadError extends Error {
  status: Exclude<ValidationEvidenceFile['status'], 'available' | 'ambiguous'>;
  constructor(status: EvidenceReadError['status']) { super(status); this.status = status; }
}

/** Refuse symlinks at every component, including an otherwise in-root symlink. Never follow a declaration outside repo. */
function localFile(repo: string, path: string, limit = MAX_FILE_BYTES): Buffer {
  const parts = path.split('/');
  if (!path || path.includes('\\') || path.includes('\0') || path.includes('%') || path.includes(':')
      || parts.some(part => !part || part === '.' || part === '..')) throw new EvidenceReadError('unsafe');
  let current = repo;
  for (let index = 0; index < parts.length; index++) {
    current = join(current, parts[index]);
    let stat;
    try { stat = lstatSync(current); }
    catch (error) {
      throw new EvidenceReadError((error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable');
    }
    if (stat.isSymbolicLink()) throw new EvidenceReadError('unsafe');
    if (index < parts.length - 1) {
      if (!stat.isDirectory()) throw new EvidenceReadError('unreadable');
    } else if (!stat.isFile() || stat.size > limit) throw new EvidenceReadError('unreadable');
  }
  try { return readFileSync(current); } catch { throw new EvidenceReadError('unreadable'); }
}

/** Cases are prose, not structured file declarations. Only explicit file tokens are inspected; prose remains unchanged. */
function fileReferences(value: string): string[] {
  const tokens = value.match(/https?:\/\/[^\s<>"'`，；]+|(?:[A-Za-z]:)?[./\\]*(?:[A-Za-z0-9_.%+-]+[/\\])+[A-Za-z0-9_.%+-]+\.(?:py|json|md|csv|ts|tsx|txt|svg|pdf|html|yaml|yml)(?=$|[^A-Za-z0-9_.%+-])/g) ?? [];
  return [...new Set(tokens.filter(token => !/^https?:\/\//.test(token)))];
}

function inspectReference(repo: string, plugin: string, reference: string): ValidationEvidenceFile {
  // tests/ is used both for repository tests and plugin-local tests by the current manifests.
  // If both exist, do not guess which one was intended.
  const candidates = reference.startsWith('tests/') ? [reference, `plugins/${plugin}/${reference}`]
    : /^(?:validation|src|assets)\//.test(reference) ? [`plugins/${plugin}/${reference}`] : [reference];
  const found: { path: string; sha256: string }[] = [];
  const failures: EvidenceReadError['status'][] = [];
  for (const path of candidates) {
    try { found.push({ path, sha256: digest(localFile(repo, path)) }); }
    catch (error) { failures.push(error instanceof EvidenceReadError ? error.status : 'unreadable'); }
  }
  // An unsafe candidate must not silently fall back to a different file with the same name.
  if (failures.includes('unsafe')) return { reference, status: 'unsafe' };
  if (found.length > 1) return { reference, status: 'ambiguous', candidates: found.map(file => file.path) };
  if (found.length === 1) return { reference, status: 'available', ...found[0] };
  return { reference, status: failures.includes('unreadable') ? 'unreadable' : 'missing', candidates };
}

function capability(repo: string, plugin: string, value: ObjectValue, index: number): ValidationEvidenceCapability {
  const issues: string[] = [];
  const id = text(value.id) ?? `undeclared-${index + 1}`;
  if (!text(value.id) || !text(value.title)) issues.push('能力标识或名称缺失。');
  const validation = object(value.validation) ? value.validation : {};
  const level = VALIDATION_LEVELS.slice(0, -1).includes(validation.level as ValidationLevel) ? validation.level as ValidationLevel : 'unknown';
  if (level === 'unknown') issues.push('没有可识别的验证级别声明。');
  const cases = strings(validation.cases);
  if (!Array.isArray(validation.cases) || cases.length !== validation.cases.length) issues.push('验证算例声明缺失或含无效条目。');
  if (!cases.length && level !== 'unverified' && level !== 'unknown') issues.push('声明了验证级别，但未列出对照算例。');
  return {
    id, title: text(value.title) ?? id, kind: text(value.kind) ?? 'unknown',
    method_version: text(value.method_version), description: text(value.description) ?? '',
    limitations: strings(value.limitations), declared_level: level,
    references: cases.map(reference => ({ text: reference, files: fileReferences(reference).map(path => inspectReference(repo, plugin, path)) })),
    issues,
  };
}

function plugin(repo: string, record: ObjectValue): ValidationEvidencePlugin {
  const id = record.plugin_id as string;
  const expectedPath = `plugins/${id}/plugin.json`;
  const result: ValidationEvidencePlugin = {
    id, name: id, version: text(record.version) ?? '未声明', manifest_path: expectedPath,
    current_manifest_sha256: null, declared_release_digest: typeof record.release_digest === 'string' && HASH.test(record.release_digest) ? record.release_digest : null,
    seal_verification: 'not_performed', validation_note: null, capabilities: [], issues: [],
  };
  if (!result.declared_release_digest) result.issues.push('发布索引没有有效的封签摘要。');
  if (record.manifest !== expectedPath) {
    result.issues.push('发布索引的清单路径不符合插件目录约定，已拒绝读取。');
    return result;
  }
  let manifest: unknown;
  try {
    const bytes = localFile(repo, expectedPath, MAX_MANIFEST_BYTES);
    result.current_manifest_sha256 = digest(bytes);
    manifest = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    result.issues.push(error instanceof EvidenceReadError && error.status === 'unsafe'
      ? '插件清单路径含链接或不安全路径，已拒绝读取。' : '插件清单缺失、无法读取或格式无效。');
    return result;
  }
  if (!object(manifest) || manifest.schema !== 'cablesim.plugin/2' || manifest.id !== id || manifest.version !== record.version) {
    result.issues.push('插件清单的格式、标识或版本与发布索引不一致，未采用其中的能力声明。');
    return result;
  }
  result.name = text(manifest.name) ?? id;
  result.validation_note = object(manifest.presentation) ? text(manifest.presentation.validation_note) : null;
  if (!Array.isArray(manifest.capabilities)) {
    result.issues.push('插件清单没有有效的能力列表。');
    return result;
  }
  const seen = new Set<string>();
  for (const [index, value] of manifest.capabilities.entries()) {
    if (!object(value)) { result.issues.push('能力列表含无法读取的条目。'); continue; }
    const row = capability(repo, id, value, index);
    if (seen.has(row.id)) { result.issues.push(`能力标识重复：${row.id}。`); continue; }
    seen.add(row.id);
    result.capabilities.push(row);
  }
  return result;
}

export function readValidationEvidence(repository: string): ValidationEvidenceIndex {
  const repo = resolve(repository);
  let registry: unknown;
  try { registry = JSON.parse(localFile(repo, 'plugins/registry.json', MAX_MANIFEST_BYTES).toString('utf8')); }
  catch { throw new StudioError({ code: 'VALIDATION_INDEX_UNAVAILABLE', message: '无法读取本机插件发布索引。请核对程序文件是否完整。' }, 503); }
  if (!object(registry) || registry.schema_version !== 'cablesim.catalog/2' || !Array.isArray(registry.plugins)) {
    throw new StudioError({ code: 'VALIDATION_INDEX_INVALID', message: '本机插件发布索引格式无效。' }, 503);
  }
  const issues: string[] = [];
  const seen = new Set<string>();
  const plugins: ValidationEvidencePlugin[] = [];
  for (const record of registry.plugins) {
    if (!object(record) || typeof record.plugin_id !== 'string' || !PLUGIN_ID.test(record.plugin_id)) {
      issues.push('发布索引包含无效的插件标识，已跳过该条目。'); continue;
    }
    if (seen.has(record.plugin_id)) { issues.push(`发布索引包含重复插件：${record.plugin_id}。`); continue; }
    seen.add(record.plugin_id);
    plugins.push(plugin(repo, record));
  }
  const levels = Object.fromEntries(VALIDATION_LEVELS.map(level => [level, 0])) as Record<ValidationLevel, number>;
  for (const entry of plugins) for (const row of entry.capabilities) levels[row.declared_level]++;
  return {
    schema: 'cablesim.validation-evidence/1', checked_at: new Date().toISOString(), execution: 'not_run', approval: 'not_assessed',
    counts: { plugins: plugins.length, capabilities: Object.values(levels).reduce((sum, count) => sum + count, 0), levels }, plugins, issues,
  };
}
