// Exact 2D boundary export for explicitly modelled circular and sectoral profiles.
// Unsupported stranded, helical, tape and corrugated structures are refused rather than flattened to circles.
import { cableShape } from './geometry.ts';
import type { CableType, Material } from './types.ts';

const fmt = (value: number) => {
  if (!Number.isFinite(value)) throw new Error('DXF 坐标包含非有限数值。');
  const rounded = Number(value.toFixed(6));
  return Object.is(rounded, -0) ? '0' : String(rounded);
};
const layerName = (value: string) => value.toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, 60) || 'CABLE_SECTION';

export function buildCableDxf(cable: CableType, materials: readonly Material[], title = cable.label): string {
  for (const core of cable.cores) {
    if (core.conductor.form !== 'solid_round' && core.conductor.form !== 'sectoral') {
      throw new Error('DXF 当前只开放实心圆或显式扇形导体；' + core.id + ' 的构造为 ' + core.conductor.form + '，不会以圆形包络冒充真实截面。');
    }
    for (const layer of core.layers) {
      const form = layer.form ?? 'unspecified';
      if (['corrugated', 'tape', 'wires'].includes(form) || (layer.corrugation_depth ?? 0) > 0) {
        throw new Error('DXF 尚未开放 ' + layer.role + ' 的 ' + form + ' 真实截面；请使用原始 STEP 或等待对应轮廓导出实现。');
      }
      if (['metallic_screen', 'armour'].includes(layer.role) && form !== 'smooth') {
        throw new Error(layer.role + ' 缺少可验证的连续圆环轮廓，DXF 导出已拒绝。');
      }
    }
  }
  for (const layer of cable.common_layers) {
    const form = layer.form ?? 'unspecified';
    if (['corrugated', 'tape', 'wires'].includes(form) || (layer.corrugation_depth ?? 0) > 0) {
      throw new Error('DXF 尚未开放公共层 ' + layer.role + ' 的 ' + form + ' 真实截面。');
    }
    if (['metallic_screen', 'armour'].includes(layer.role) && form !== 'smooth') {
      throw new Error(layer.role + ' 缺少可验证的连续圆环轮廓，DXF 导出已拒绝。');
    }
  }

  const shape = cableShape(cable, materials);
  if (!shape.rings.length) throw new Error('型号没有可导出的断面边界。');
  const coreIndex = new Map(cable.cores.map((core, index) => [core.id, index + 1]));
  const entities = shape.rings.map(ring => {
    if (!(ring.outer > 0)) throw new Error('断面边界 ' + ring.id + ' 的外半径无效。');
    const core = ring.core ? coreIndex.get(ring.core) : undefined;
    const layer = layerName(core ? 'CORE_' + String(core).padStart(2, '0') + '_' + ring.role : 'COMMON_' + ring.role);
    return { layer, cx: ring.cx * 1000, cz: ring.cz * 1000, inner: ring.inner * 1000, radius: ring.outer * 1000,
      profile: ring.profile ? { angle: ring.profile.angle_rad, rotation: ring.profile.rotation_rad } : undefined };
  });
  const names = [...new Set(entities.map(item => item.layer))];
  const rows = [
    '0','SECTION','2','HEADER','9','$ACADVER','1','AC1015','9','$INSUNITS','70','4',
    '9','$MEASUREMENT','70','1','0','ENDSEC',
    '0','SECTION','2','TABLES',
    '0','TABLE','2','LTYPE','70','1','0','LTYPE','2','CONTINUOUS','70','0','3','Solid line','72','65','73','0','40','0.0','0','ENDTAB',
    '0','TABLE','2','LAYER','70',String(names.length),
    ...names.flatMap(name => ['0','LAYER','2',name,'70','0','62','7','6','CONTINUOUS']),
    '0','ENDTAB','0','ENDSEC',
    '999','CableSimPro · ' + title,'999','Units: millimetres. Boundary contours only; no hatch fill or inferred conductor strands.',
    '0','SECTION','2','ENTITIES',
    ...entities.flatMap(item => {
      if (!item.profile) return ['0','CIRCLE','8',item.layer,'10',fmt(item.cx),'20',fmt(item.cz),'30','0','40',fmt(item.radius)];
      const start = item.profile.rotation - item.profile.angle / 2;
      const end = item.profile.rotation + item.profile.angle / 2;
      const point = (radius: number, angle: number): [string, string] => [fmt(item.cx + radius * Math.cos(angle)), fmt(item.cz + radius * Math.sin(angle))];
      const [outerStartX, outerStartY] = point(item.radius, start);
      const [outerEndX, outerEndY] = point(item.radius, end);
      const [innerStartX, innerStartY] = point(item.inner, start);
      const [innerEndX, innerEndY] = point(item.inner, end);
      const line = (x1: string, y1: string, x2: string, y2: string) => ['0','LINE','8',item.layer,'10',x1,'20',y1,'30','0','11',x2,'21',y2,'31','0'];
      const arc = (radius: number) => ['0','ARC','8',item.layer,'10',fmt(item.cx),'20',fmt(item.cz),'30','0','40',fmt(radius),
        '50',fmt(start * 180 / Math.PI),'51',fmt(end * 180 / Math.PI)];
      if (item.inner <= 0) return [
        ...line(fmt(item.cx), fmt(item.cz), outerStartX, outerStartY), ...arc(item.radius),
        ...line(outerEndX, outerEndY, fmt(item.cx), fmt(item.cz)),
      ];
      return [
        ...line(innerStartX, innerStartY, outerStartX, outerStartY), ...arc(item.radius),
        ...line(outerEndX, outerEndY, innerEndX, innerEndY), ...arc(item.inner),
      ];
    }),
    '0','ENDSEC','0','EOF',
  ];
  return rows.join('\n') + '\n';
}
