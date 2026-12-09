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

test('DXF refuses strand geometry rather than exporting a circular envelope', () => {
  assert.throws(() => buildCableDxf(cable('stranded_round'), materials), /不会以圆形包络冒充真实截面/);
});
\n\ntest('2D section refuses stranded conductors and helical layers rather than drawing circular substitutes', () => {\n  assert.throws(() => cableShape(cable('stranded_round'), materials), /不会以圆形包络冒充真实截面/);\n  const taped = cable('solid_round');\n  taped.cores[0].layers[0].form = 'tape';\n  assert.throws(() => cableShape(taped, materials), /不会用圆环包络替代/);\n});\n