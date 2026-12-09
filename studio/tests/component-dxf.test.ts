import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCableDxf } from '../shared/component-dxf.ts';
import { cableShape } from '../shared/geometry.ts';
import type { CableType, Material } from '../shared/types.ts';

const materials: Material[] = [
  { id: 'material/cu', label: '铜', category: 'conductor' },
  { id: 'material/xlpe', label: 'XLPE', category: 'insulation' },
];
const cable = (form: string): CableType => ({
  id: 'cable_type/test', label: '测试电缆', construction: 'single_core',
  rating: { u0: 6000, max_conductor_temperature: { normal: 363.15 } },
  cores: [{
    id: 'core/1', x: 0, z: 0,
    conductor: { material: 'material/cu', form, nominal_area: 240e-6, diameter: .018 },
    layers: [{ role: 'insulation', material: 'material/xlpe', thickness: .0034, form: 'smooth' }],
  }],
  common_layers: [],
});

test('DXF exports mm-unit concentric boundaries on semantic layers', () => {
  const text = buildCableDxf(cable('solid_round'), materials);
  assert.ok(text.includes('$INSUNITS'));
  assert.ok(text.includes('CORE_01_CONDUCTOR'));
  assert.ok(text.includes('CORE_01_INSULATION'));
  assert.equal((text.match(/CIRCLE/g) ?? []).length, 2);
  assert.ok(text.endsWith('\n0\nEOF\n'));
});

test('DXF exports sectoral conductor and layer boundaries as arcs and radial lines', () => {
  const sector = cable('sectoral');
  sector.cores[0].conductor.sector_angle_deg = 90;
  sector.cores[0].conductor.sector_rotation_deg = 0;
  const text = buildCableDxf(sector, materials);
  assert.ok(text.includes('ARC'));
  assert.ok(text.includes('LINE'));
  assert.ok(text.includes('CORE_01_CONDUCTOR'));
});

test('DXF refuses strand geometry rather than exporting a circular envelope', () => {
  assert.throws(() => buildCableDxf(cable('stranded_round'), materials), /不会以圆形包络冒充真实截面/);
  assert.throws(() => buildCableDxf(cable('sectoral'), materials), /必须明确提供/);
});

test('2D section draws explicitly dimensioned sectoral conductors as sector profiles', () => {
  const sector = cable('sectoral');
  sector.cores[0].conductor.sector_angle_deg = 90;
  sector.cores[0].conductor.sector_rotation_deg = 0;
  const shape = cableShape(sector, materials);
  assert.equal(shape.rings[0].profile?.angle_rad, Math.PI / 2);
  assert.equal(shape.radius, sector.cores[0].conductor.diameter / 2);
});

test('2D section refuses stranded conductors and helical layers rather than drawing circular substitutes', () => {
  assert.throws(() => cableShape(cable('stranded_round'), materials), /不会以圆形包络冒充真实截面/);
  assert.throws(() => cableShape(cable('sectoral'), materials), /必须明确提供/);
  const taped = cable('solid_round');
  taped.cores[0].layers[0].form = 'tape';
  assert.throws(() => cableShape(taped, materials), /不会用圆环包络替代/);
});
