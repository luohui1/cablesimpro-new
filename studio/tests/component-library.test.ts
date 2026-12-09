import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createApp, type App } from '../host/server.ts';
import type { ComponentAssembly } from '../shared/component-types.ts';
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
  const importOperation = app.studio.operations.get('components.assembly.import');
  const updateOperation = app.studio.operations.get('components.assembly.update');
  assert.ok(importOperation && updateOperation);

  const original = await importOperation.execute({ spec: entry.id, version }, { by: 'human' }) as ComponentAssembly;
  const insulation = original.instances.find(item => item.semantic_role === 'insulation' && item.dimensions_m.thickness);
  assert.ok(insulation, 'assembly should include a dimensioned insulation component');
  const originalThickness = insulation.dimensions_m.thickness;
  const revised = await updateOperation.execute({
    spec: entry.id, version, expected_assembly_sha256: original.assembly_sha256,
    updates: [{ instance_id: insulation.instance_id, dimensions_m: { thickness: originalThickness * 1.05 } }],
  }, { by: 'human' }) as ComponentAssembly;

  assert.equal(revised.revision, original.revision + 1);
  assert.notEqual(revised.assembly_sha256, original.assembly_sha256);
  assert.equal(revised.instances.find(item => item.instance_id === insulation.instance_id)?.dimensions_m.thickness,
    originalThickness * 1.05);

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
