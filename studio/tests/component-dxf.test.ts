import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCableDxf } from '../shared/component-dxf.ts';
import { cableShape, sectorBoundary, sectorRingPath } from '../shared/geometry.ts';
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
  assert.equal((text.match(/CIRCLE/g) ?? []).length, 3);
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
  assert.equal(shape.rings[0].outer, sector.cores[0].conductor.diameter / 2);
  assert.equal(shape.radius, sector.cores[0].conductor.diameter / 2 + sector.cores[0].layers[0].thickness);
});

test('2D section refuses stranded conductors and helical layers rather than drawing circular substitutes', () => {
  assert.throws(() => cableShape(cable('stranded_round'), materials), /不会以圆形包络冒充真实截面/);
  assert.throws(() => cableShape(cable('sectoral'), materials), /必须明确提供/);
  const taped = cable('solid_round');
  taped.cores[0].layers[0].form = 'tape';
  assert.throws(() => cableShape(taped, materials), /不会用圆环包络替代/);
});


test('sector layer uses the circular-join CAD parallel curve in SVG and DXF', () => {
  const sector = cable('sectoral');
  sector.cores[0].conductor.sector_angle_deg = 90;
  sector.cores[0].conductor.sector_rotation_deg = 720;
  const shape = cableShape(sector, materials);
  const ring = shape.rings[1];
  const base = ring.profileRadius!;
  const offset = ring.outer - base;
  const edges = sectorBoundary([0, 0], ring.profile!, base, offset);
  assert.deepEqual(edges.map(edge => edge.kind), ['line', 'arc', 'arc', 'arc', 'line', 'arc']);
  for (const [index, edge] of edges.entries()) {
    const next = edges[(index + 1) % edges.length];
    assert.ok(Math.hypot(edge.to[0] - next.from[0], edge.to[1] - next.from[1]) < 1e-12);
  }
  // For a 90° right-facing sector, the offset must extend behind the arc centre.
  // Its rounded vertex reaches -3.4 mm, unlike a larger sharp wedge.
  const vertex = edges.at(-1)!;
  assert.ok(vertex.kind === 'arc' && vertex.start < Math.PI && vertex.end > Math.PI);
  assert.ok(Math.abs(vertex.radius - .0034) < 1e-12);
  const path = sectorRingPath(ring, 0, 0, 1000);
  assert.equal((path.match(/ A /g) ?? []).length, 5);
  assert.match(path, /A 12\.4 12\.4 0 0 0 /);

  const rows = buildCableDxf(sector, materials, '双行\n0\r标签').trimEnd().split('\n');
  assert.equal(rows.length % 2, 0);
  assert.ok(rows.includes('CableSimPro · 双行 0 标签'));
  const groups = rows.filter((_, index) => index % 2 === 0).map((code, index) => [code, rows[index * 2 + 1]]);
  assert.equal(groups.filter(([code, value]) => code === '0' && value === 'ARC').length, 6);
  assert.equal(groups.filter(([code, value]) => code === '0' && value === 'LINE').length, 6);
  assert.ok(groups.filter(([code]) => code === '50' || code === '51').every(([, value]) => Number(value) >= 0 && Number(value) < 360));
});

test('offset sector envelope matches the furthest native profile feature', () => {
  const sector = cable('sectoral');
  sector.cores[0].x = -.025;
  sector.cores[0].conductor.sector_angle_deg = 90;
  sector.cores[0].conductor.sector_rotation_deg = 0;
  assert.ok(Math.abs(cableShape(sector, materials).radius - .0284) < 1e-12);
});

test('a semicircle has no zero-length vertex arc', () => {
  const profile = { angle_rad: Math.PI, rotation_rad: 0 };
  const edges = sectorBoundary([0, 0], profile, .009, .0034);
  assert.equal(edges.length, 5);
  for (const [index, edge] of edges.entries()) {
    const next = edges[(index + 1) % edges.length];
    assert.ok(Math.hypot(edge.to[0] - next.from[0], edge.to[1] - next.from[1]) < 1e-12);
  }
});

test('schematic installation envelope remains available for stranded cable', () => {
  const stranded = cable('stranded_round');
  assert.throws(() => cableShape(stranded, materials), /不会以圆形包络冒充真实截面/);
  assert.equal(cableShape(stranded, materials, { schematic: true }).radius, .0124);
});
