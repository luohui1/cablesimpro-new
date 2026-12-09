import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createApp, type App } from '../host/server.ts';
import type { ComponentAssembly, ComponentCatalog } from '../shared/component-types.ts';
import type { LibraryEntry } from '../shared/types.ts';

const home = mkdtempSync(join(tmpdir(), 'cable-components-'));
let app: App;

before(async () => {
  app = createApp({ home, runtime: null });
  const bundled = await app.studio.core.call<LibraryEntry[]>('library.bundled');
  app.studio.library.seed(bundled, 'component-test');
});

after(async () => {
  await app.close();
  rmSync(home, { recursive: true, force: true });
});

test('component assembly revisions are immutable and pinned to a product version', async () => {
  const entry = app.studio.library.entries().find(item =>
    item.payload.cable_type.cores.some(core => core.layers.some(layer => layer.role === 'insulation' && layer.thickness > 0)));
  assert.ok(entry, 'bundled product library should contain an insulated cable');
  const version = Number(entry.version);
  const registerOperation = app.studio.operations.get('components.definition.register');
  const catalogOperation = app.studio.operations.get('components.catalog');
  const importOperation = app.studio.operations.get('components.assembly.import');
  const updateOperation = app.studio.operations.get('components.assembly.update');
  const publishOperation = app.studio.operations.get('components.assembly.publish');
  const geometryOperation = app.studio.operations.get('components.geometry');
  assert.ok(registerOperation && catalogOperation && importOperation && updateOperation && publishOperation && geometryOperation,
    'component operations must be registered by the production Studio host');
  const catalog = await catalogOperation.execute({}, { by: 'human' }) as ComponentCatalog;
  assert.ok(catalog.roles.length >= 15, 'component role templates should be exposed to the UI');
  const material = entry.payload.materials[0]!;
  const registered = await registerOperation.execute({ component_id: 'component/test-engineer-defined', version: '1.0.0',
    name: '工程师自定义绝缘组件', family: 'polymer', semantic_role: 'insulation', geometry_capability: 'concentric_layer',
    material_ref: material.id, dimensions_m: { thickness: .002 }, manufacturing: { form: 'smooth' },
    source: { kind: 'engineer', reference: '工程图 TEST-001', document_revision: 'A' }, verification: 'unverified' }, { by: 'human' });
  assert.equal((registered as { component_id: string }).component_id, 'component/test-engineer-defined');
  await assert.rejects(() => registerOperation.execute({ component_id: 'component/test-engineer-defined', version: '1.0.0',
    name: '不可覆盖版本', family: 'polymer', semantic_role: 'insulation', geometry_capability: 'concentric_layer',
    material_ref: material.id, source: { kind: 'engineer', reference: '工程图 TEST-002' }, verification: 'unverified' }, { by: 'human' }),
    error => (error as { code?: string }).code === 'COMPONENT_VERSION_CONFLICT');

  const original = await importOperation.execute({ spec: entry.id, version }, { by: 'human' }) as ComponentAssembly;
  const insulation = original.instances.find(item => item.semantic_role === 'insulation' && item.dimensions_m.thickness);
  assert.ok(insulation, 'assembly should include a dimensioned insulation component');
  const originalThickness = insulation.dimensions_m.thickness;
  const alternateMaterial = entry.payload.materials.find(material => material.id !== insulation.material_ref);
  const revised = await updateOperation.execute({
    spec: entry.id, version, expected_assembly_sha256: original.assembly_sha256,
    updates: [{ instance_id: insulation.instance_id, dimensions_m: { thickness: originalThickness * 1.05 },
      ...(alternateMaterial ? { material_ref: alternateMaterial.id } : {}) }],
  }, { by: 'human' }) as ComponentAssembly;

  assert.equal(revised.revision, original.revision + 1);
  assert.notEqual(revised.assembly_sha256, original.assembly_sha256);
  assert.equal(revised.instances.find(item => item.instance_id === insulation.instance_id)?.dimensions_m.thickness,
    originalThickness * 1.05);
  if (alternateMaterial) {
    const changed = revised.instances.find(item => item.instance_id === insulation.instance_id)!;
    assert.equal(changed.material_ref, alternateMaterial.id);
    assert.notEqual(changed.component_id, insulation.component_id);
    assert.equal(changed.definition_digest.length, 64);
  }

  const storedOriginal = app.studio.library.db.prepare(
    'SELECT body FROM component_assembly WHERE spec_id = ? AND spec_version = ? AND revision = ?',
  ).get(entry.id, version, original.revision) as { body: string };
  assert.equal((JSON.parse(storedOriginal.body) as ComponentAssembly).assembly_sha256, original.assembly_sha256);
  assert.equal(app.studio.library.entry(entry.id, version).content_sha256, entry.content_sha256);
  assert.equal(app.studio.library.entry(entry.id, version).payload.cable_type.cores
    .find(core => core.id === insulation.core_id)?.layers.find(layer => layer.role === 'insulation')?.thickness,
    originalThickness);

  await assert.rejects(
    () => updateOperation.execute({
      spec: entry.id, version, expected_assembly_sha256: original.assembly_sha256,
      updates: [{ instance_id: insulation.instance_id, dimensions_m: { thickness: originalThickness } }],
    }, { by: 'human' }),
    error => (error as { code?: string }).code === 'COMPONENT_ASSEMBLY_MOVED',
  );
});
