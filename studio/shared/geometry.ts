// Drawing geometry derived from the domain document; lengths in metres, z upward, ground at z = 0.
// The ring construction follows the CableSimPro drawing code (frontend/src/features/drawing/cable-geometry.ts).
import { ROLE_NAMES } from './format.ts';
import type { CableType, DomainDocument, Material, Section } from './types.ts';

export type Tone = 'conductor' | 'aluminium' | 'semi' | 'insulation' | 'metal' | 'sheath' | 'fill';
export interface SectorProfile { angle_rad: number; rotation_rad: number }
export type ProfilePoint = [x: number, z: number];
export type ProfileEdge =
  | { kind: 'line'; from: ProfilePoint; to: ProfilePoint }
  | { kind: 'arc'; center: ProfilePoint; radius: number; start: number; end: number; from: ProfilePoint; to: ProfilePoint };
const polar = ([x, z]: ProfilePoint, radius: number, angle: number): ProfilePoint =>
  [x + radius * Math.cos(angle), z + radius * Math.sin(angle)];

/** CCW convex sector parallel curve, matching the native CAD circular-join offset. SI lengths, z up. */
export function sectorBoundary(center: ProfilePoint, profile: SectorProfile, radius: number, offset = 0): ProfileEdge[] {
  const a = profile.rotation_rad - profile.angle_rad / 2, b = a + profile.angle_rad;
  const na = a - Math.PI / 2, nb = b + Math.PI / 2;
  const arc = (c: ProfilePoint, r: number, start: number, end: number): Extract<ProfileEdge, { kind: 'arc' }> =>
    ({ kind: 'arc', center: c, radius: r, start, end, from: polar(c, r, start), to: polar(c, r, end) });
  const line = (from: ProfilePoint, to: ProfilePoint): ProfileEdge => ({ kind: 'line', from, to });
  const outer = arc(center, radius + offset, a, b);
  if (offset === 0) return [line(center, outer.from), outer, line(outer.to, center)];
  const firstCorner = arc(polar(center, radius, a), offset, na, a);
  const secondCorner = arc(polar(center, radius, b), offset, b, nb);
  const vertex = arc(center, offset, nb, na + 2 * Math.PI);
  return [
    line(vertex.to, firstCorner.from), firstCorner, outer, secondCorner, line(secondCorner.to, vertex.from),
    ...(vertex.end - vertex.start > 1e-12 ? [vertex] : []),
  ];
}

/** SVG uses y down, so the same CCW profile requires a zero sweep flag. */
export function sectorRingPath(ring: Ring, x: number, y: number, scale: number): string {
  if (!ring.profile || ring.profileRadius === undefined) return '';
  const center: ProfilePoint = [ring.cx, ring.cz];
  const point = ([px, pz]: ProfilePoint) => `${x + px * scale} ${y - pz * scale}`;
  const loop = (offset: number) => {
    const edges = sectorBoundary(center, ring.profile!, ring.profileRadius!, offset);
    return `M ${point(edges[0].from)} ` + edges.map(edge => edge.kind === 'line'
      ? `L ${point(edge.to)}`
      : `A ${edge.radius * scale} ${edge.radius * scale} 0 ${edge.end - edge.start > Math.PI ? 1 : 0} 0 ${point(edge.to)}`).join(' ') + ' Z';
  };
  const outer = loop(Math.max(0, ring.outer - ring.profileRadius));
  return ring.inner > 0 ? outer + ' ' + loop(Math.max(0, ring.inner - ring.profileRadius)) : outer;
}
export interface Ring {
  id: string;
  number: number;
  role: string;
  name: string;
  tone: Tone;
  material: string;
  inner: number;
  outer: number;
  cx: number;
  cz: number;
  /** Radial thickness, or the diameter for a conductor. */
  size: number;
  core?: string;
  profile?: SectorProfile;
  /** Declared base radius, before applying the layer parallel curve. */
  profileRadius?: number;
}
export interface CableShape { radius: number; rings: Ring[] }

const TONES: Record<string, Tone> = { conductor: 'conductor', semiconductor: 'semi', insulation: 'insulation', metal: 'metal', polymer: 'sheath', filler: 'fill' };

export function cableShape(cable: CableType, materials: readonly Material[], options: { schematic?: boolean } = {}): CableShape {
  const byId = new Map(materials.map(material => [material.id, material]));
  const rings: Ring[] = [];
  let envelope = 0;
  const add = (ring: Omit<Ring, 'number' | 'name' | 'tone'>) => {
    const material = byId.get(ring.material);
    if (!material) throw new Error(`材料引用缺失：${ring.material}`);
    const prefix = ring.core && cable.cores.length > 1 ? `芯 ${cable.cores.findIndex(core => core.id === ring.core) + 1} · ` : '';
    rings.push({ ...ring, number: rings.length + 1, name: prefix + (ROLE_NAMES[ring.role] ?? ring.role), tone: ring.role === 'conductor' && material.standard_kind === 'aluminium' ? 'aluminium' : TONES[material.category] ?? 'fill' });
  };
  for (const core of cable.cores) {
    const form = core.conductor.form;
    if (!options.schematic && form !== 'solid_round' && form !== 'sectoral') {
      throw new Error('二维断面仅支持实心圆或显式扇形导体；' + core.id + ' 的构造为 ' + form + '，不会以圆形包络冒充真实截面。');
    }
    let profile: SectorProfile | undefined;
    if (form === 'sectoral') {
      const angle = core.conductor.sector_angle_deg;
      const rotation = core.conductor.sector_rotation_deg;
      if (typeof angle !== 'number' || !Number.isFinite(angle) || angle <= 0 || angle > 180 || typeof rotation !== 'number' || !Number.isFinite(rotation)) {
        throw new Error(core.id + ' 扇形导体必须明确提供 0–180° 夹角和旋转角。');
      }
      profile = { angle_rad: angle * Math.PI / 180, rotation_rad: (rotation % 360) * Math.PI / 180 };
    }
    let outer = core.conductor.diameter / 2;
    add({ id: `${core.id}/conductor`, role: 'conductor', material: core.conductor.material, inner: 0, outer, cx: core.x, cz: core.z,
          size: core.conductor.diameter, core: core.id, ...(profile ? { profile, profileRadius: core.conductor.diameter / 2 } : {}) });
    for (const layer of core.layers) {
      const layerForm = layer.form ?? 'unspecified';
      const corrugated = layerForm === 'corrugated';
      const depth = corrugated ? (layer.corrugation_depth ?? 0) : 0;
      if (corrugated && (layer.role !== 'metallic_sheath' || depth <= 0 || !(layer.corrugation_pitch && layer.corrugation_pitch > 0))) {
        throw new Error('波纹金属护套必须有正的峰谷深度和轴向节距。');
      }
      if (!options.schematic && (['tape', 'wires'].includes(layerForm) || ((layer.corrugation_depth ?? 0) > 0 && !corrugated))) {
        throw new Error('二维断面尚未实现 ' + layer.role + ' 的 ' + layerForm + ' 真实轮廓，不会用圆环包络替代。');
      }
      if (['metallic_screen', 'metallic_sheath', 'armour'].includes(layer.role)
          && layerForm !== 'smooth' && !(layer.role === 'metallic_sheath' && corrugated) && !options.schematic) {
        throw new Error(layer.role + ' 尚未提供连续轮廓，二维断面已拒绝绘制。');
      }
      const inner = outer + depth;
      outer += layer.thickness + depth;
      add({ id: `${core.id}/${layer.role}`, role: layer.role, material: layer.material, inner, outer, cx: core.x, cz: core.z,
            size: layer.thickness, core: core.id, ...(profile ? { profile, profileRadius: core.conductor.diameter / 2 } : {}) });
    }
    if (profile) {
      const base = core.conductor.diameter / 2, offset = outer - base;
      const distance = Math.hypot(core.x, core.z);
      const delta = ((Math.atan2(core.z, core.x) - profile.rotation_rad + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
      if (Math.abs(delta) <= profile.angle_rad / 2) envelope = Math.max(envelope, distance + outer);
      else {
        const a = profile.rotation_rad - profile.angle_rad / 2, b = profile.rotation_rad + profile.angle_rad / 2;
        envelope = Math.max(envelope, offset + Math.max(distance, Math.hypot(core.x + base * Math.cos(a), core.z + base * Math.sin(a)),
          Math.hypot(core.x + base * Math.cos(b), core.z + base * Math.sin(b))));
      }
    } else envelope = Math.max(envelope, Math.hypot(core.x, core.z) + outer);
  }
  let radius = envelope;
  for (const layer of cable.common_layers) {
    const form = layer.form ?? 'unspecified';
    const corrugated = form === 'corrugated';
    const depth = corrugated ? (layer.corrugation_depth ?? 0) : 0;
    if (corrugated && (layer.role !== 'metallic_sheath' || depth <= 0 || !(layer.corrugation_pitch && layer.corrugation_pitch > 0))) {
      throw new Error('波纹金属护套必须有正的峰谷深度和轴向节距。');
    }
    if (!options.schematic && (['tape', 'wires'].includes(form) || ((layer.corrugation_depth ?? 0) > 0 && !corrugated))) {
      throw new Error('二维断面尚未实现公共层 ' + layer.role + ' 的 ' + form + ' 真实轮廓，不会用圆环包络替代。');
    }
    if (['metallic_screen', 'metallic_sheath', 'armour'].includes(layer.role)
        && form !== 'smooth' && !(layer.role === 'metallic_sheath' && corrugated) && !options.schematic) {
      throw new Error(layer.role + ' 尚未提供连续圆环轮廓，二维断面已拒绝绘制。');
    }
    const inner = radius + depth;
    radius += layer.thickness + depth;
    // The filler occupies the space between the cores, so it is drawn as a disc behind them.
    const filler = layer.role === 'filler' && cable.cores.length > 1;
    add({ id: `common/${layer.role}`, role: layer.role, material: layer.material, inner: filler ? 0 : inner, outer: radius, cx: 0, cz: 0, size: layer.thickness });
  }
  return { radius, rings };
}

export interface Placed {
  id: string;
  circuit: string;
  circuitLabel: string;
  phase: string;
  x: number;
  z: number;
  radius: number;
  enclosure?: string | null;
}
export interface Bounds { left: number; right: number; top: number; bottom: number }
export interface SectionShape { cables: Placed[]; bounds: Bounds; shape: CableShape }

export function sectionShape(document: DomainDocument): SectionShape {
  const section: Section = document.sections[0];
  const cable = document.cable_types[0];
  // Installation diagrams use nominal envelopes, not manufacturing/CAD cross sections.
  const shape = cableShape(cable, document.materials, { schematic: true });
  const owners = new Map(document.circuits.flatMap(circuit => circuit.cables.map(item => [item.id, { circuit, phase: item.phase }] as const)));
  const cables = section.placements.map(placement => {
    const owner = owners.get(placement.cable);
    if (!owner) throw new Error(`截面中的电缆 ${placement.cable} 不属于任何回路。`);
    return { id: placement.cable, circuit: owner.circuit.id, circuitLabel: owner.circuit.label, phase: owner.phase, x: placement.x, z: placement.z,
             radius: shape.radius, enclosure: placement.enclosure };
  });
  const bounds: Bounds = { left: Infinity, right: -Infinity, top: 0, bottom: Infinity };
  const include = (x: number, z: number, halfWidth: number, halfHeight: number) => {
    bounds.left = Math.min(bounds.left, x - halfWidth);
    bounds.right = Math.max(bounds.right, x + halfWidth);
    bounds.bottom = Math.min(bounds.bottom, z - halfHeight);
  };
  for (const item of cables) include(item.x, item.z, item.radius, item.radius);
  for (const enclosure of section.enclosures ?? []) include(enclosure.x, enclosure.z, (enclosure.outer_diameter ?? 0) / 2, (enclosure.outer_diameter ?? 0) / 2);
  if (section.backfill) include(section.backfill.x, section.backfill.z, section.backfill.width / 2, section.backfill.height / 2);
  return { cables, bounds, shape };
}

/** A viewport that shows the ground line, every object and room for dimensions; uniform scale. */
export function fit(bounds: Bounds, width: number, height: number, margin: { top: number; right: number; bottom: number; left: number }) {
  const spanX = Math.max(bounds.right - bounds.left, .2);
  const spanZ = Math.max(bounds.top - bounds.bottom, .2);
  const scale = Math.min((width - margin.left - margin.right) / spanX, (height - margin.top - margin.bottom) / spanZ);
  const centreX = (bounds.left + bounds.right) / 2;
  const originX = margin.left + (width - margin.left - margin.right) / 2 - centreX * scale;
  const originY = margin.top + ((height - margin.top - margin.bottom) - spanZ * scale) / 2;
  return { scale, x: (value: number) => originX + value * scale, y: (z: number) => originY + (bounds.top - z) * scale };
}

/** Colour for a conductor temperature between the ambient and the limit: cool blue to hot red. */
export function heat(temperature: number, ambient: number, limit: number): string {
  const ratio = Math.max(0, Math.min(1.15, (temperature - ambient) / Math.max(1, limit - ambient)));
  const stops: [number, [number, number, number]][] = [[0, [59, 130, 196]], [.45, [86, 178, 124]], [.75, [234, 179, 60]], [1, [220, 76, 60]], [1.15, [150, 30, 40]]];
  const upper = stops.findIndex(([at]) => ratio <= at);
  if (upper <= 0) return `rgb(${stops[0][1].join(',')})`;
  const [a, colourA] = stops[upper - 1];
  const [b, colourB] = stops[upper];
  const t = (ratio - a) / (b - a);
  return `rgb(${colourA.map((channel, index) => Math.round(channel + (colourB[index] - channel) * t)).join(',')})`;
}
