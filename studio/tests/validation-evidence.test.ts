import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { readValidationEvidence } from '../host/validation-evidence.ts';

const ID = 'cablesim.evidence-example';
const manifestPath = `plugins/${ID}/plugin.json`;
const manifest = (capabilities: unknown[]) => ({ schema: 'cablesim.plugin/2', id: ID, name: '证据示例', version: '1.2.3', capabilities });
const method = (level: unknown, cases: unknown) => ({ id: 'steady-rating', title: '稳态方法', kind: 'method', method_version: '1.0.0', limitations: ['仅适用已声明工况'], validation: { level, cases } });
function put(root: string, path: string, body: string | object) {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
}
function fixture(t: test.TestContext, capabilities: unknown[]) {
  const root = mkdtempSync(join(tmpdir(), 'studio-evidence-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  put(root, 'plugins/registry.json', { schema_version: 'cablesim.catalog/2', plugins: [{ plugin_id: ID, version: '1.2.3', manifest: manifestPath, release_digest: 'a'.repeat(64) }] });
  put(root, manifestPath, manifest(capabilities));
  return root;
}

test('declared levels, readable references and execution/approval remain separate', t => {
  const root = fixture(t, [method('reference-benchmark', ['Published example 4', 'tests/example.py: independent reference'])]);
  put(root, 'tests/example.py', 'raise RuntimeError("this file must never execute")');
  const result = readValidationEvidence(root);
  assert.equal(result.execution, 'not_run');
  assert.equal(result.approval, 'not_assessed');
  assert.equal(result.counts.capabilities, 1);
  assert.equal(result.counts.levels['reference-benchmark'], 1);
  const plugin = result.plugins[0];
  assert.equal(plugin.seal_verification, 'not_performed');
  assert.equal(plugin.declared_release_digest, 'a'.repeat(64));
  assert.equal(plugin.current_manifest_sha256, createHash('sha256').update(readFileSync(join(root, manifestPath))).digest('hex'));
  assert.deepEqual(plugin.capabilities[0].references[0], { text: 'Published example 4', files: [] });
  const file = plugin.capabilities[0].references[1].files[0];
  assert.equal(file.status, 'available');
  assert.equal(file.path, 'tests/example.py');
  assert.equal(file.sha256, createHash('sha256').update(readFileSync(join(root, 'tests/example.py'))).digest('hex'));
});

test('plugin-local tests resolve explicitly; ambiguous and missing files are not guessed', t => {
  const root = fixture(t, [method('analytic-benchmark', ['tests/local.py', 'tests/both.py', 'validation/compare.py', 'tests/missing.py'])]);
  put(root, `plugins/${ID}/tests/local.py`, 'local');
  put(root, `plugins/${ID}/tests/both.py`, 'plugin');
  put(root, 'tests/both.py', 'repository');
  put(root, `plugins/${ID}/validation/compare.py`, 'comparison');
  const files = readValidationEvidence(root).plugins[0].capabilities[0].references.map(reference => reference.files[0]);
  assert.deepEqual(files.map(file => file.status), ['available', 'ambiguous', 'available', 'missing']);
  assert.equal(files[0].path, `plugins/${ID}/tests/local.py`);
  assert.deepEqual(files[1].candidates, ['tests/both.py', `plugins/${ID}/tests/both.py`]);
  assert.equal(files[1].sha256, undefined);
  assert.equal(files[2].path, `plugins/${ID}/validation/compare.py`);
});

test('traversal, absolute and Windows paths are refused; external links are not fetched', t => {
  const root = fixture(t, [method('interface-tested', ['../../secret.py', '/tmp/secret.py', 'C:\\private\\secret.py', 'tests/%2e%2e/secret.py', 'https://example.invalid/tests/example.py'])]);
  const references = readValidationEvidence(root).plugins[0].capabilities[0].references;
  assert.deepEqual(references.slice(0, 4).map(reference => reference.files[0].status), ['unsafe', 'unsafe', 'unsafe', 'unsafe']);
  assert.deepEqual(references[4].files, []);
  assert.ok(references.every(reference => reference.files.every(file => !file.sha256)));
});

test('file token parsing keeps extensions whole and does not treat a source test as a compiled file', t => {
  const root = fixture(t, [method('interface-tested', ['tests/example.pyc is not the source', 'plugin-tests/example.py::test_reference'])]);
  put(root, 'tests/example.py', 'source');
  put(root, 'plugin-tests/example.py', 'explicit reference');
  const references = readValidationEvidence(root).plugins[0].capabilities[0].references;
  assert.deepEqual(references[0].files, []);
  assert.equal(references[1].files[0].path, 'plugin-tests/example.py');
});

test('symlinked files and parent directories are not followed, even inside repo', t => {
  const root = fixture(t, [method('interface-tested', ['tests/linked.py', 'validation/linked/example.py'])]);
  put(root, 'safe/example.py', 'secret reference content');
  mkdirSync(join(root, 'tests'), { recursive: true });
  mkdirSync(join(root, `plugins/${ID}/validation`), { recursive: true });
  symlinkSync(join(root, 'safe/example.py'), join(root, 'tests/linked.py'));
  symlinkSync(join(root, 'safe'), join(root, `plugins/${ID}/validation/linked`), 'dir');
  const files = readValidationEvidence(root).plugins[0].capabilities[0].references.flatMap(reference => reference.files);
  assert.deepEqual(files.map(file => file.status), ['unsafe', 'unsafe']);
  assert.ok(files.every(file => !file.sha256));
});

test('unsupported validation declarations remain unknown and empty benchmark evidence is flagged', t => {
  const root = fixture(t, [method('certified', []), { ...method('analytic-benchmark', []), id: 'empty' }, { ...method('unverified', []), id: 'pending' }]);
  const result = readValidationEvidence(root);
  assert.deepEqual(result.plugins[0].capabilities.map(capability => capability.declared_level), ['unknown', 'analytic-benchmark', 'unverified']);
  assert.equal(result.counts.levels.unknown, 1);
  assert.ok(result.plugins[0].capabilities[0].issues.length);
  assert.ok(result.plugins[0].capabilities[1].issues.some(issue => issue.includes('未列出对照算例')));
  assert.deepEqual(result.plugins[0].capabilities[2].issues, []);
});

test('manifest identity mismatch or malformed JSON exposes the gap without adopting capabilities', t => {
  const root = fixture(t, [method('analytic-benchmark', ['tests/example.py'])]);
  put(root, manifestPath, { ...manifest([method('analytic-benchmark', [])]), version: '9.9.9' });
  let plugin = readValidationEvidence(root).plugins[0];
  assert.deepEqual(plugin.capabilities, []);
  assert.ok(plugin.issues.some(issue => issue.includes('不一致')));
  put(root, manifestPath, '{broken');
  plugin = readValidationEvidence(root).plugins[0];
  assert.deepEqual(plugin.capabilities, []);
  assert.ok(plugin.issues.some(issue => issue.includes('格式无效')));
});

test('registry paths are bound to their plugin and invalid registries fail closed', t => {
  const root = fixture(t, []);
  put(root, 'plugins/registry.json', { schema_version: 'cablesim.catalog/2', plugins: [{ plugin_id: ID, version: '1.2.3', manifest: '../outside.json' }] });
  let result = readValidationEvidence(root);
  assert.equal(result.counts.capabilities, 0);
  assert.ok(result.plugins[0].issues.some(issue => issue.includes('已拒绝读取')));
  put(root, 'plugins/registry.json', { schema_version: 'cablesim.catalog/2', plugins: [{ plugin_id: '../unsafe' }] });
  result = readValidationEvidence(root);
  assert.deepEqual(result.plugins, []);
  assert.ok(result.issues.length);
  put(root, 'plugins/registry.json', { schema_version: 'unexpected', plugins: [] });
  assert.throws(() => readValidationEvidence(root), { code: 'VALIDATION_INDEX_INVALID' });
});

test('duplicate plugin or capability identifiers are reported and never double-counted', t => {
  const root = fixture(t, [method('unverified', []), method('unverified', [])]);
  const registry = JSON.parse(readFileSync(join(root, 'plugins/registry.json'), 'utf8'));
  registry.plugins.push(registry.plugins[0]);
  put(root, 'plugins/registry.json', registry);
  const result = readValidationEvidence(root);
  assert.equal(result.counts.plugins, 1);
  assert.equal(result.counts.capabilities, 1);
  assert.ok(result.issues.some(issue => issue.includes('重复插件')));
  assert.ok(result.plugins[0].issues.some(issue => issue.includes('能力标识重复')));
});
