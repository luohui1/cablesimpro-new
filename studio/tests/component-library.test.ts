import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createApp, type App } from '../host/server.ts';
import { digest } from '../host/store.ts';
import type { ComponentAssembly, ComponentCatalog } from '../shared/component-types.ts';
import type { LibraryEntry } from '../shared/types.ts';

const home = mkdtempSync(join(tmpdir(), 'cable-components-'));
let app: App;

before(async () => {
  app = createApp({ home, runtime: null });
  const bundled = await app.studio.core.call<LibraryEntry[]>('library.bundled');
  const original = bundled.find(item => item.id === 'public.qifan.yjlw03-110kv-800');
  assert.ok(original);
  const noPitch = structuredClone(original);
  noPitch.id = 'test.corrugation-without-pitch';
  noPitch.name = '波纹缺节距测试样件';
  noPitch.family = '波纹缺节距试验';
  noPitch.state = 'demo';
  noPitch.source = '由测试构造，非厂家资料';
  const sheath = noPitch.payload.cable_type.cores[0].layers.find(layer => layer.role === 'metallic_sheath');
  assert.ok(sheath);
  delete sheath.corrugation_pitch;
  noPitch.content_sha256 = digest(noPitch.payload);
  app.studio.library.seed([...bundled, noPitch], 'component-test');
});

after(async () => {
  await app.close();
  rmSync(home, { recursive: true, force: true });
});

test('component assembly revisions are immutable and pinned to a product version', async () => {
  const entry = app.studio.library.entries().find(item =>
    item.id === 'public.qifan.yjlw03-110kv-800' && item.payload.cable_type.cores.some(core => core.layers.some(layer => layer.role === 'insulation' && layer.thickness > 0)));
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
  const insulationLayer = entry.payload.cable_type.cores.flatMap(core => core.layers).find(layer => layer.role === 'insulation' && layer.thickness > 0);
  assert.ok(insulationLayer);
  const material = entry.payload.materials.find(item => item.id === insulationLayer.material)!;
  const registered = await registerOperation.execute({ component_id: 'component/test-engineer-defined', version: '1.0.0',
    name: '工程师自定义绝缘组件', family: 'polymer', semantic_role: 'insulation', geometry_capability: 'concentric_layer',
    material_ref: material.id, dimensions_m: { thickness: .002 }, manufacturing: { form: 'smooth' },
    source: { kind: 'engineer', reference: '工程图 TEST-001', document_revision: 'A' }, verification: 'unverified' }, { by: 'human' });
  assert.equal((registered as { component_id: string }).component_id, 'component/test-engineer-defined');
  await assert.rejects(() => registerOperation.execute({ component_id: 'component/test-invalid-dimension', version: '1.0.0',
    name: '无效尺寸组件', family: 'polymer', semantic_role: 'insulation', geometry_capability: 'concentric_layer',
    material_ref: material.id, dimensions_m: { unknown_parameter: .001 }, source: { kind: 'engineer', reference: '图纸 INVALID' }, verification: 'unverified' }, { by: 'human' }),
    error => (error as { code?: string }).code === 'COMPONENT_DIMENSION_INVALID');
  await assert.rejects(() => registerOperation.execute({ component_id: 'component/test-invalid-role', version: '1.0.0',
    name: '角色几何不匹配', family: 'polymer', semantic_role: 'insulation', geometry_capability: 'helical_wire',
    material_ref: material.id, source: { kind: 'engineer', reference: '图纸 INVALID' }, verification: 'unverified' }, { by: 'human' }),
    error => (error as { code?: string }).code === 'COMPONENT_GEOMETRY_ROLE_MISMATCH');
  await assert.rejects(() => registerOperation.execute({ component_id: 'component/test-invalid-family', version: '1.0.0',
    name: '组件族不匹配', family: 'metallic', semantic_role: 'insulation', geometry_capability: 'concentric_layer',
    material_ref: material.id, source: { kind: 'engineer', reference: '图纸 INVALID' }, verification: 'unverified' }, { by: 'human' }),
    error => (error as { code?: string }).code === 'COMPONENT_FAMILY_MISMATCH');
  await assert.rejects(() => registerOperation.execute({ component_id: 'component/test-invalid-form', version: '1.0.0',
    name: '构造与几何不匹配', family: 'polymer', semantic_role: 'insulation', geometry_capability: 'concentric_layer',
    material_ref: material.id, manufacturing: { form: 'corrugated' }, source: { kind: 'engineer', reference: '图纸 INVALID' }, verification: 'unverified' }, { by: 'human' }),
    error => (error as { code?: string }).code === 'COMPONENT_GEOMETRY_FORM_MISMATCH');
  await assert.rejects(() => registerOperation.execute({ component_id: 'component/test-unknown-water-blocking', version: '1.0.0',
    name: '未指定构造的阻水层', family: 'barrier', semantic_role: 'water_blocking', geometry_capability: 'concentric_layer',
    material_ref: material.id, manufacturing: {}, source: { kind: 'engineer', reference: '图纸 INVALID' }, verification: 'unverified' }, { by: 'human' }),
    error => (error as { code?: string }).code === 'COMPONENT_GEOMETRY_FORM_MISMATCH');
  await assert.rejects(() => registerOperation.execute({ component_id: 'component/test-engineer-defined', version: '1.0.0',
    name: '不可覆盖版本', family: 'polymer', semantic_role: 'insulation', geometry_capability: 'concentric_layer',
    material_ref: material.id, source: { kind: 'engineer', reference: '工程图 TEST-002' }, verification: 'unverified' }, { by: 'human' }),
    error => (error as { code?: string }).code === 'COMPONENT_VERSION_CONFLICT');

  const original = await importOperation.execute({ spec: entry.id, version }, { by: 'human' }) as ComponentAssembly;
  const insulation = original.instances.find(item => item.semantic_role === 'insulation' && item.dimensions_m.thickness);
  assert.ok(insulation, 'assembly should include a dimensioned insulation component');
  const insulationCore = entry.payload.cable_type.cores.find(core => core.id === insulation.core_id)!;
  const insulationLayerIndex = insulationCore.layers.findIndex(layer => layer.role === 'insulation' && layer.thickness > 0);
  assert.equal(insulation.source_key, 'layer:' + insulationLayerIndex, 'component instances must point to the exact source layer');
  const originalThickness = insulation.dimensions_m.thickness;
  const alternateMaterial = entry.payload.materials.find(material => material.id !== insulation.material_ref);
  const attachParams = { spec: entry.id, version, expected_assembly_sha256: original.assembly_sha256,
    updates: [{ instance_id: insulation.instance_id, component_id: 'component/test-engineer-defined', component_version: '1.0.0',
      dimensions_m: { thickness: originalThickness * 1.05 } }] };
  const attachReview = await app.studio.reviewFor(updateOperation, attachParams);
  assert.ok(attachReview.changes.some(change => change.field === 'definition'), 'human review should show the selected component definition');
  assert.ok(attachReview.changes.some(change => change.field === 'thickness'), 'human review should show physical dimension changes');

  const attached = await app.studio.invoke('components.assembly.update', attachParams, { by: 'human' }) as ComponentAssembly;
  const attachedInsulation = attached.instances.find(item => item.instance_id === insulation.instance_id)!;
  assert.equal(attachedInsulation.component_id, 'component/test-engineer-defined');
  assert.equal(attachedInsulation.component_version, '1.0.0');
  assert.equal(attachedInsulation.material_ref, insulation.material_ref);
  assert.equal(attachedInsulation.definition_digest.length, 64);
  assert.equal(attachedInsulation.dimensions_m.thickness, originalThickness * 1.05);

  const revised = alternateMaterial ? await updateOperation.execute({
    spec: entry.id, version, expected_assembly_sha256: attached.assembly_sha256,
    updates: [{ instance_id: insulation.instance_id, material_ref: alternateMaterial.id }],
  }, { by: 'human' }) as ComponentAssembly : attached;

  assert.equal(revised.revision, original.revision + (alternateMaterial ? 2 : 1));
  assert.notEqual(revised.assembly_sha256, original.assembly_sha256);
  if (alternateMaterial) {
    const changed = revised.instances.find(item => item.instance_id === insulation.instance_id)!;
    assert.equal(changed.material_ref, alternateMaterial.id);
    assert.notEqual(changed.component_id, attachedInsulation.component_id);
    assert.equal(changed.definition_digest.length, 64);
  }

  const currentThickness = revised.instances.find(item => item.instance_id === insulation.instance_id)!.dimensions_m.thickness;
  await assert.rejects(() => updateOperation.execute({
    spec: entry.id, version, expected_assembly_sha256: revised.assembly_sha256,
    updates: [{ instance_id: insulation.instance_id, dimensions_m: { thickness: currentThickness } }],
  }, { by: 'human' }), error => (error as { code?: string }).code === 'COMPONENT_UPDATE_EMPTY');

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

  const published = await app.studio.invoke('components.assembly.publish', {
    spec: entry.id, version, expected_assembly_sha256: revised.assembly_sha256, note: '组件装配集成发布验收',
  }, { by: 'human' }) as { version: number; assembly: ComponentAssembly };
  assert.equal(published.version, version + 1);
  const publishedEntry = app.studio.library.entry(entry.id, published.version);
  const publishedLayer = publishedEntry.payload.cable_type.cores.find(core => core.id === insulation.core_id)!
    .layers.find(layer => layer.role === 'insulation')!;
  assert.equal(publishedLayer.thickness, currentThickness);
  if (alternateMaterial) assert.equal(publishedLayer.material, revised.instances.find(item => item.instance_id === insulation.instance_id)!.material_ref);
  assert.notEqual(publishedEntry.content_sha256, entry.content_sha256);
  assert.equal(published.assembly.spec_version, published.version);
  assert.equal(published.assembly.source_content_sha256, publishedEntry.content_sha256);
  assert.deepEqual(published.assembly.instances, revised.instances, 'publishing must preserve pinned component definitions and provenance');
  assert.equal(app.studio.library.specView(entry.id, published.version).closure, null, 'old table closure cannot validate revised geometry');
  assert.equal(app.studio.library.entry(entry.id, version).content_sha256, entry.content_sha256);

  const latestAssemblyRow = app.studio.library.db.prepare(
    'SELECT assembly_id FROM component_assembly WHERE spec_id = ? AND spec_version = ? ORDER BY revision DESC LIMIT 1',
  ).get(entry.id, version) as { assembly_id: string };
  app.studio.library.db.prepare('UPDATE component_assembly SET body = ? WHERE assembly_id = ?')
    .run(JSON.stringify({ ...revised, created_by: 'tampered' }), latestAssemblyRow.assembly_id);
  const getAssemblyOperation = app.studio.operations.get('components.assembly.get');
  assert.ok(getAssemblyOperation);
  await assert.rejects(() => getAssemblyOperation.execute({ spec: entry.id, version }, { by: 'human' }),
    error => (error as { code?: string }).code === 'COMPONENT_ASSEMBLY_CORRUPT');

  app.studio.library.db.prepare('UPDATE component_definition SET body = ? WHERE component_id = ? AND version = ?')
    .run(JSON.stringify({ ...(registered as object), name: 'tampered' }), 'component/test-engineer-defined', '1.0.0');
  await assert.rejects(() => catalogOperation.execute({}, { by: 'human' }),
    error => (error as { code?: string }).code === 'COMPONENT_DEFINITION_CORRUPT');
  app.studio.library.db.prepare('UPDATE component_definition SET body = ? WHERE component_id = ? AND version = ?')
    .run(JSON.stringify(registered), 'component/test-engineer-defined', '1.0.0');
});

test('known corrugation stays unavailable until a complete, sourced profile is attached', async () => {
  const spec = 'test.corrugation-without-pitch';
  const version = 1;
  const params = { spec, version };
  const byHuman = { by: 'human' as const };
  const original = await app.studio.invoke('components.assembly.import', params, byHuman) as ComponentAssembly;
  const sheath = original.instances.find(instance => instance.semantic_role === 'metallic_sheath');
  assert.ok(sheath);
  assert.equal(sheath.manufacturing.form, 'corrugated');
  assert.equal(sheath.dimensions_m.corrugation_pitch, undefined, 'legacy-style test record omits pitch');
  const catalog = await app.studio.invoke('components.catalog', {}, byHuman) as ComponentCatalog;
  assert.equal(catalog.definitions.find(item => item.component_id === sheath.component_id)?.geometry_capability, 'not_implemented');
  const declared = {
    component_id: 'component/test-corrugated-shell', version: '1.0.0', name: '尺寸明确的波纹护套试验用例',
    family: 'metallic', semantic_role: 'metallic_sheath', geometry_capability: 'corrugated_shell',
    material_ref: sheath.material_ref, dimensions_m: { thickness: .001, corrugation_depth: .001, corrugation_pitch: .008 },
    manufacturing: { form: 'corrugated' }, source: { kind: 'drawing', reference: '测试图纸 DRAW-CORR-DEMO' },
    verification: 'unverified',
  };
  await assert.rejects(app.studio.invoke('components.definition.register',
    { ...declared, dimensions_m: { ...declared.dimensions_m, corrugation_pitch: .001 } }, byHuman),
  error => (error as { code?: string }).code === 'COMPONENT_CORRUGATION_DIMENSIONS_REQUIRED');
  await app.studio.invoke('components.definition.register', declared, byHuman);
  const revised = await app.studio.invoke('components.assembly.update', {
    ...params, expected_assembly_sha256: original.assembly_sha256,
    updates: [{ instance_id: sheath.instance_id, component_id: declared.component_id, component_version: declared.version }],
  }, byHuman) as ComponentAssembly;
  const updated = revised.instances.find(instance => instance.instance_id === sheath.instance_id);
  assert.deepEqual(updated?.dimensions_m, { ...sheath.dimensions_m, ...declared.dimensions_m });
  assert.equal(updated?.source.reference, declared.source.reference);
});
