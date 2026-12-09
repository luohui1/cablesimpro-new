// Persistent, version-pinned component definitions and assemblies for the product library.
// This is an additive SQLite extension; it does not alter the product-library schema or PR #2 files.
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, linkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { arr, bool, int, map, obj, opt, str, union } from '@earendil-works/pi-schema';
import type { LibraryEntry } from '../shared/types.ts';
import type {
  ComponentAssembly, ComponentCatalog, ComponentDefinition, ComponentGeometry, ComponentInstance,
  ComponentRole, GeometryCapability,
} from '../shared/component-types.ts';
import { StudioError } from './core.ts';
import type { Context, Operation, Studio } from './operations.ts';
import { digest } from './store.ts';

const ROLE_LABELS: Record<string, string> = {
  conductor: '导体', conductor_screen: '导体屏蔽', insulation: '绝缘', insulation_screen: '绝缘屏蔽',
  metallic_screen: '金属屏蔽', metallic_sheath: '金属护套', filler: '填充', water_blocking: '阻水层',
  binder: '包带', tape: '带材', bedding: '内衬层', separator: '隔离套', armour: '铠装', oversheath: '外护套',
};
const SOURCE = {
  kind: 'internal' as const,
  reference: 'CableSimPro 组件角色模板；实际尺寸与制造参数由绑定型号版本的组件实例提供。',
  document_revision: null, page_or_clause: null, verified_by: null,
};
const ROLE_TEMPLATES: ComponentCatalog['roles'] = [
  { component_id: 'component/conductor-round', name: '实心圆导体', semantic_role: 'conductor', family: 'electrical', geometry_capability: 'solid_round' },
  { component_id: 'component/conductor-stranded', name: '圆绞导体', semantic_role: 'conductor', family: 'electrical', geometry_capability: 'helical_wire' },
  { component_id: 'component/conductor-sector', name: '扇形导体', semantic_role: 'conductor', family: 'electrical', geometry_capability: 'explicit_profile' },
  { component_id: 'component/conductor-hollow', name: '中空导体（未开放）', semantic_role: 'conductor', family: 'electrical', geometry_capability: 'not_implemented' },
  { component_id: 'component/conductor-screen', name: '导体屏蔽', semantic_role: 'conductor_screen', family: 'polymer', geometry_capability: 'concentric_layer' },
  { component_id: 'component/insulation', name: '绝缘层', semantic_role: 'insulation', family: 'polymer', geometry_capability: 'concentric_layer' },
  { component_id: 'component/insulation-screen', name: '绝缘屏蔽', semantic_role: 'insulation_screen', family: 'polymer', geometry_capability: 'concentric_layer' },
  { component_id: 'component/metallic-screen', name: '金属屏蔽', semantic_role: 'metallic_screen', family: 'metallic', geometry_capability: 'helical_wire' },
  { component_id: 'component/metallic-sheath', name: '金属护套', semantic_role: 'metallic_sheath', family: 'metallic', geometry_capability: 'concentric_layer' },
  { component_id: 'component/corrugated-sheath', name: '波纹金属护套（几何未实现）', semantic_role: 'metallic_sheath', family: 'metallic', geometry_capability: 'not_implemented' },
  { component_id: 'component/filler', name: '填充', semantic_role: 'filler', family: 'filling', geometry_capability: 'profile_offset' },
  { component_id: 'component/water-blocking', name: '阻水层（几何未实现）', semantic_role: 'water_blocking', family: 'barrier', geometry_capability: 'not_implemented' },
  { component_id: 'component/binder', name: '包带', semantic_role: 'binder', family: 'mechanical', geometry_capability: 'helical_tape' },
  { component_id: 'component/bedding', name: '内衬层', semantic_role: 'bedding', family: 'polymer', geometry_capability: 'concentric_layer' },
  { component_id: 'component/separator', name: '隔离套', semantic_role: 'separator', family: 'polymer', geometry_capability: 'concentric_layer' },
  { component_id: 'component/armour-wire', name: '钢丝铠装', semantic_role: 'armour', family: 'metallic', geometry_capability: 'helical_wire' },
  { component_id: 'component/armour-tape', name: '钢带铠装', semantic_role: 'armour', family: 'metallic', geometry_capability: 'two_tape' },
  { component_id: 'component/oversheath', name: '外护套', semantic_role: 'oversheath', family: 'polymer', geometry_capability: 'concentric_layer' },
];

const DIMENSION_KEYS = new Set([
  'diameter', 'nominal_area', 'thickness', 'corrugation_depth', 'corrugation_pitch', 'wire_diameter',
  'lay_length', 'tape_width', 'nominal_tape_thickness', 'minimum_thickness', 'maximum_thickness',
  'mean_thickness', 'mean_wire_diameter', 'screen_inner_diameter', 'minimum_tape_thickness', 'reverse_binder_width',
]);
const TABLES = `
CREATE TABLE IF NOT EXISTS component_definition (
  component_id TEXT NOT NULL, version TEXT NOT NULL, definition_sha256 TEXT NOT NULL,
  body TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL,
  PRIMARY KEY (component_id, version)
) STRICT;
CREATE TABLE IF NOT EXISTS component_assembly (
  assembly_id TEXT PRIMARY KEY, spec_id TEXT NOT NULL, spec_version INTEGER NOT NULL, revision INTEGER NOT NULL,
  source_content_sha256 TEXT NOT NULL, assembly_sha256 TEXT NOT NULL UNIQUE, body TEXT NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT NOT NULL,
  UNIQUE (spec_id, spec_version, revision)
) STRICT;
CREATE TABLE IF NOT EXISTS component_geometry (
  artifact_sha256 TEXT PRIMARY KEY, assembly_sha256 TEXT NOT NULL, manifest_sha256 TEXT NOT NULL,
  file_name TEXT NOT NULL, created_at TEXT NOT NULL,
  FOREIGN KEY (assembly_sha256) REFERENCES component_assembly(assembly_sha256),
  UNIQUE (assembly_sha256, artifact_sha256)
) STRICT;
`;

type Raw = Record<string, unknown>;
type DefinitionMap = Map<string, ComponentDefinition>;
const selected = obj({ spec: str({ minLength: 1, maxLength: 160 }), version: opt(int({ minimum: 1 })) });
const exact = obj({ spec: str({ minLength: 1, maxLength: 160 }), version: int({ minimum: 1 }) });
const geometryInput = obj({ spec: str({ minLength: 1, maxLength: 160 }), version: int({ minimum: 1 }), force: opt(bool()) });
const assemblyUpdateInput = obj({
  spec: str({ minLength: 1, maxLength: 160 }), version: int({ minimum: 1 }),
  expected_assembly_sha256: str({ pattern: '^[a-f0-9]{64}$' }),
  updates: arr(obj({ instance_id: str({ minLength: 1, maxLength: 160 }), material_ref: opt(str({ minLength: 1, maxLength: 160 })),
    dimensions_m: opt(map(num())), manufacturing: opt(map(union([str(), num(), bool()]))) }), { minItems: 1, maxItems: 128 }),
});
const publishInput = obj({ spec: str({ minLength: 1, maxLength: 160 }), version: int({ minimum: 1 }),
  expected_assembly_sha256: str({ pattern: '^[a-f0-9]{64}

function fail(code: string, message: string, status = 422): never {
  throw new StudioError({ code, message }, status);
}
function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90) || 'component';
}
function asRecord(value: unknown): Raw {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Raw : {};
}
function scalarProperties(source: Raw, excluded: Set<string>): Record<string, string | number | boolean> {
  const result: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(source)) {
    if (excluded.has(key) || value === null || value === undefined) continue;
    if (typeof value === 'string' || typeof value === 'boolean') result[key] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) result[key] = value;
  }
  return result;
}
function dimensions(source: Raw, keys: string[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 10) result[key] = value;
  }
  return result;
}
function familyFor(role: string): ComponentDefinition['family'] {
  if (role === 'conductor') return 'electrical';
  if (['metallic_screen', 'metallic_sheath', 'armour'].includes(role)) return 'metallic';
  if (role === 'filler') return 'filling';
  if (role === 'water_blocking') return 'barrier';
  if (['binder', 'tape'].includes(role)) return 'mechanical';
  return 'polymer';
}
function capabilityFor(role: string, form: string, raw: Raw): GeometryCapability {
  if (role === 'conductor') {
    if (form === 'stranded_round') return 'helical_wire';
    if (form === 'sectoral') return 'explicit_profile';
    if (form === 'solid_round') return 'solid_round';
    return 'not_implemented';
  }
  if (form === 'corrugated') return 'not_implemented';
  if (form === 'wires') return 'helical_wire';
  if (form === 'tape') {
    if (raw.tape_application === 'two_tape_gap' && role === 'armour') return 'two_tape';
    if (raw.tape_application === 'single_gap' && raw.overlap == null && role !== 'armour') return 'helical_tape';
    return 'not_implemented';
  }
  if (role === 'armour' || role === 'binder' || (role === 'metallic_sheath' && form !== 'smooth')) return 'not_implemented';
  if (role === 'metallic_screen' && form !== 'smooth') return 'not_implemented';
  if (role === 'filler') return 'profile_offset';
  if (form === 'smooth' || form === 'unspecified') return 'concentric_layer';
  return 'not_implemented';
}
function makeDefinition(role: string, form: string, material: string, raw: Raw): ComponentDefinition {
  const capability = capabilityFor(role, form, raw);
  const notes = capability === 'not_implemented'
    ? ['已登记语义组件；当前 CAD 内核不支持此几何，生成时将明确拒绝，不会生成替代实体。']
    : form === 'stranded_round_compacted'
      ? ['当前 CAD 按设计外径包络表示，不代表真实压实单丝接触形态。']
      : form === 'segmental'
        ? ['当前 CAD 按设计外径包络表示，未建分割缝。']
        : form === 'unspecified' && role === 'conductor'
          ? ['仅表示已声明外径包络；单丝构造未指定，不代表真实绞线实体。'] : [];
  const definition: ComponentDefinition = {
    schema_version: 'cablesim.component-definition/1',
    component_id: 'component/' + slug(role + '-' + form + '-' + (typeof raw.tape_application === 'string' ? raw.tape_application : '') + '-' + material),
    version: '1.0.0', name: `${ROLE_LABELS[role] ?? role} · ${form}`.slice(0, 120),
    family: familyFor(role), semantic_role: role as ComponentRole, geometry_capability: capability,
    material_ref: material, dimensions_m: {}, manufacturing: {}, source: SOURCE,
    verification: 'unverified', notes,
  };
  return definition;
}
function buildAssembly(entry: LibraryEntry, revision: number, actor: string): { assembly: ComponentAssembly; definitions: DefinitionMap } {
  const cable = entry.payload.cable_type as unknown as Raw & { id: string; construction: ComponentAssembly['construction']; cores: Raw[]; common_layers: Raw[] };
  const materials = new Set(entry.payload.materials.map(item => item.id));
  const definitions: DefinitionMap = new Map();
  const instances: ComponentInstance[] = [];
  const add = (rawValue: unknown, role: string, target: 'core' | 'common', coreId: string | null) => {
    const raw = asRecord(rawValue);
    const material = raw.material;
    if (typeof material !== 'string' || !materials.has(material)) fail('COMPONENT_MATERIAL_MISSING', `${role} 的材料引用缺失或不属于此型号版本。`);
    const form = typeof raw.form === 'string' ? raw.form : 'unspecified';
    const definition = makeDefinition(role, form, material, raw);
    const key = `${definition.component_id}@${definition.version}`;
    definitions.set(key, definition);
    const keys = role === 'conductor'
      ? ['diameter', 'nominal_area', 'wire_diameter', 'lay_length', 'mean_wire_diameter']
      : ['thickness', 'corrugation_depth', 'corrugation_pitch', 'wire_diameter', 'lay_length', 'tape_width',
          'nominal_tape_thickness', 'minimum_thickness', 'maximum_thickness', 'mean_thickness', 'mean_wire_diameter',
          'screen_inner_diameter', 'minimum_tape_thickness', 'reverse_binder_width'];
    const dims = dimensions(raw, keys);
    const manufacturing = scalarProperties(raw, new Set(['role', 'material', ...keys]));
    const instance: ComponentInstance = {
      schema_version: 'cablesim.component-instance/1',
      instance_id: `component-instance/${slug(`${entry.id}-v${entry.version}-${target}-${coreId ?? 'common'}-${role}`)}`,
      component_id: definition.component_id, component_version: definition.version,
      semantic_role: role as ComponentRole, target, core_id: coreId,
      material_ref: material, dimensions_m: dims, manufacturing, source: SOURCE,
      definition_digest: digest(definition),
    };
    instances.push(instance);
  };
  if (!Array.isArray(cable.cores) || cable.cores.length < 1 || cable.cores.length > 16) fail('COMPONENT_CORE_COUNT', '组件装配仅接受 1–16 个明确定位的线芯。');
  for (const coreValue of cable.cores) {
    const core = asRecord(coreValue);
    const coreId = typeof core.id === 'string' ? core.id : '';
    if (!coreId) fail('COMPONENT_CORE_ID', '组件装配缺少稳定线芯 ID。');
    add(core.conductor, 'conductor', 'core', coreId);
    const layers = Array.isArray(core.layers) ? core.layers : [];
    for (const layer of layers) add(layer, String(asRecord(layer).role ?? ''), 'core', coreId);
  }
  for (const layer of cable.common_layers ?? []) add(layer, String(asRecord(layer).role ?? ''), 'common', null);
  const corePositions = cable.cores.map(value => {
    const core = asRecord(value);
    return { core_id: String(core.id), x_m: typeof core.x === 'number' ? core.x : 0, z_m: typeof core.z === 'number' ? core.z : 0 };
  });
  const createdAt = new Date().toISOString();
  const base = {
    schema_version: 'cablesim.component-assembly/1' as const,
    assembly_id: `assembly/${slug(entry.id)}-v${Number(entry.version)}-r${revision}`,
    spec_id: entry.id, spec_version: Number(entry.version), revision,
    source_content_sha256: entry.content_sha256,
    source_reference: (entry.source || '来源未提供').slice(0, 4000),
    construction: cable.construction, core_positions: corePositions, instances,
    created_at: createdAt, created_by: actor.slice(0, 120),
  };
  return { assembly: { ...base, assembly_sha256: digest(base) }, definitions };
}
function ensureTables(studio: Studio): void { studio.library.db.exec(TABLES); }
function listDefinitions(studio: Studio): ComponentDefinition[] {
  const rows = studio.library.db.prepare('SELECT body FROM component_definition ORDER BY component_id, version').all() as { body: string }[];
  return rows.map(row => JSON.parse(row.body) as ComponentDefinition);
}
function readAssembly(studio: Studio, spec: string, version: number): ComponentAssembly | null {
  const row = studio.library.db.prepare(
    'SELECT body FROM component_assembly WHERE spec_id = ? AND spec_version = ? ORDER BY revision DESC LIMIT 1',
  ).get(spec, version) as { body: string } | undefined;
  return row ? JSON.parse(row.body) as ComponentAssembly : null;
}
function importAssembly(studio: Studio, params: { spec: string; version?: number }, context: Context): ComponentAssembly {
  const entry = studio.library.entry(params.spec, params.version === undefined ? undefined : params.version);
  const version = Number(entry.version);
  const db = studio.library.db;
  const tx = db.transaction(() => {
    const old = db.prepare('SELECT body, source_content_sha256 FROM component_assembly WHERE spec_id = ? AND spec_version = ? ORDER BY revision DESC LIMIT 1')
      .get(entry.id, version) as { body: string; source_content_sha256: string } | undefined;
    if (old) {
      if (old.source_content_sha256 !== entry.content_sha256) fail('COMPONENT_SOURCE_MOVED', '组件装配已绑定其他型号内容摘要；不能覆盖原快照。', 409);
      return JSON.parse(old.body) as ComponentAssembly;
    }
    const next = db.prepare('SELECT COALESCE(MAX(revision), 0) + 1 AS revision FROM component_assembly WHERE spec_id = ? AND spec_version = ?')
      .get(entry.id, version) as { revision: number };
    const { assembly, definitions } = buildAssembly(entry, next.revision, context.by === 'agent' ? 'Agent' : studio.user);
    for (const definition of definitions.values()) {
      const definitionSha = digest(definition);
      const existing = db.prepare('SELECT definition_sha256 FROM component_definition WHERE component_id = ? AND version = ?')
        .get(definition.component_id, definition.version) as { definition_sha256: string } | undefined;
      if (existing && existing.definition_sha256 !== definitionSha) fail('COMPONENT_VERSION_CONFLICT', `组件版本不可覆盖：${definition.component_id}@${definition.version}`, 409);
      if (!existing) db.prepare('INSERT INTO component_definition (component_id, version, definition_sha256, body, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)')
        .run(definition.component_id, definition.version, definitionSha, JSON.stringify(definition), assembly.created_at, assembly.created_by);
    }
    db.prepare('INSERT INTO component_assembly (assembly_id, spec_id, spec_version, revision, source_content_sha256, assembly_sha256, body, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(assembly.assembly_id, assembly.spec_id, assembly.spec_version, assembly.revision, assembly.source_content_sha256,
        assembly.assembly_sha256, JSON.stringify(assembly), assembly.created_at, assembly.created_by);
    return assembly;
  });
  return tx();
}

const EDITABLE_DIMENSIONS = new Set(DIMENSION_KEYS);
const EDITABLE_MANUFACTURING = new Set([
  'wire_count', 'lay_direction', 'tape_count', 'overlap', 'lay_factor', 'tape_gap',
  'reverse_binder_count', 'insulated_wires', 'minimum_overlap',
]);

function registerDefinition(studio: Studio, params: {
  component_id: string; version: string; name: string; family: string; semantic_role: string; geometry_capability: string;
  material_ref: string; dimensions_m?: Record<string, number>; manufacturing?: Record<string, string | number | boolean>;
  source: { kind: string; reference: string; document_revision?: string; page_or_clause?: string; verified_by?: string };
  verification: string; notes?: string[];
}, context: Context): ComponentDefinition {
  const roles = new Set(Object.keys(ROLE_LABELS));
  const families = new Set(['electrical', 'polymer', 'metallic', 'filling', 'barrier', 'mechanical']);
  const capabilities = new Set(['solid_round', 'concentric_layer', 'profile_offset', 'helical_wire', 'helical_tape', 'two_tape', 'explicit_profile', 'not_implemented']);
  const sourceKinds = new Set(['manufacturer', 'standard', 'drawing', 'measurement', 'engineer', 'internal']);
  const verificationStates = new Set(['unverified', 'manufacturer_data', 'standard_reference', 'engineer_verified']);
  if (!roles.has(params.semantic_role) || !families.has(params.family) || !capabilities.has(params.geometry_capability)) fail('COMPONENT_DEFINITION_INVALID', '组件角色、族或几何能力不在注册词汇表中。');
  if (!sourceKinds.has(params.source.kind) || !verificationStates.has(params.verification)) fail('COMPONENT_DEFINITION_INVALID', '组件来源类型或核验状态无效。');
  if (!studio.library.entries().some(entry => entry.payload.materials.some(material => material.id === params.material_ref))) fail('COMPONENT_MATERIAL_MISSING', '材料引用尚未出现在产品材料库中：' + params.material_ref);
  for (const [key, value] of Object.entries(params.dimensions_m ?? {})) if (!key || !Number.isFinite(value) || value <= 0 || value >= 10) fail('COMPONENT_DIMENSION_INVALID', '尺寸 ' + key + ' 必须是正 SI 数值。');
  const role = params.semantic_role;
  const cap = params.geometry_capability;
  if (role === 'conductor' && !['solid_round', 'helical_wire', 'explicit_profile', 'not_implemented'].includes(cap)) fail('COMPONENT_GEOMETRY_ROLE_MISMATCH', '导体几何能力与角色不匹配。');
  if (['insulation', 'conductor_screen', 'insulation_screen', 'bedding', 'separator', 'oversheath'].includes(role) && !['concentric_layer', 'profile_offset', 'not_implemented'].includes(cap)) fail('COMPONENT_GEOMETRY_ROLE_MISMATCH', '聚合物连续层几何能力与角色不匹配。');
  if (role === 'filler' && !['profile_offset', 'explicit_profile', 'not_implemented'].includes(cap)) fail('COMPONENT_GEOMETRY_ROLE_MISMATCH', '填充层必须声明轮廓偏置、显式轮廓或未实现能力。');
  if (role === 'metallic_sheath' && !['concentric_layer', 'helical_tape', 'not_implemented'].includes(cap)) fail('COMPONENT_GEOMETRY_ROLE_MISMATCH', '金属护套几何能力与角色不匹配。');
  if (role === 'metallic_screen' && !['concentric_layer', 'helical_wire', 'not_implemented'].includes(cap)) fail('COMPONENT_GEOMETRY_ROLE_MISMATCH', '金属屏蔽几何能力与角色不匹配。');
  if (role === 'armour' && !['helical_wire', 'two_tape', 'not_implemented'].includes(cap)) fail('COMPONENT_GEOMETRY_ROLE_MISMATCH', '铠装几何能力与角色不匹配。');
  if (role === 'binder' && !['concentric_layer', 'helical_tape', 'not_implemented'].includes(cap)) fail('COMPONENT_GEOMETRY_ROLE_MISMATCH', '包带几何能力与角色不匹配。');
  if (role === 'tape' && !['helical_tape', 'two_tape', 'not_implemented'].includes(cap)) fail('COMPONENT_GEOMETRY_ROLE_MISMATCH', '带材几何能力与角色不匹配。');
  if (role === 'water_blocking' && !['profile_offset', 'helical_tape', 'not_implemented'].includes(cap)) fail('COMPONENT_GEOMETRY_ROLE_MISMATCH', '阻水层几何能力与角色不匹配。');
  const definition: ComponentDefinition = {
    schema_version: 'cablesim.component-definition/1', component_id: params.component_id, version: params.version,
    name: params.name, family: params.family as ComponentDefinition['family'], semantic_role: role as ComponentRole,
    geometry_capability: cap as GeometryCapability, material_ref: params.material_ref,
    dimensions_m: params.dimensions_m ?? {}, manufacturing: params.manufacturing ?? {},
    source: { kind: params.source.kind as ComponentDefinition['source']['kind'], reference: params.source.reference,
      document_revision: params.source.document_revision ?? null, page_or_clause: params.source.page_or_clause ?? null,
      verified_by: params.source.verified_by ?? (context.by === 'agent' ? 'Agent' : studio.user) },
    verification: params.verification as ComponentDefinition['verification'], notes: params.notes ?? [],
  };
  const definitionSha = digest(definition);
  const db = studio.library.db;
  const prior = db.prepare('SELECT body FROM component_definition WHERE component_id = ? ORDER BY version LIMIT 1')
    .get(definition.component_id) as { body: string } | undefined;
  if (prior) {
    const previous = JSON.parse(prior.body) as ComponentDefinition;
    if (previous.semantic_role !== definition.semantic_role || previous.family !== definition.family) {
      fail('COMPONENT_IDENTITY_CHANGED', '同一 component_id 的语义角色和组件族不可变；请使用新的 component_id。', 409);
    }
  }
  const existing = db.prepare('SELECT definition_sha256 FROM component_definition WHERE component_id = ? AND version = ?')
    .get(definition.component_id, definition.version) as { definition_sha256: string } | undefined;
  if (existing) fail('COMPONENT_VERSION_CONFLICT', '组件版本已经存在且不可覆盖：' + definition.component_id + '@' + definition.version, 409);
  db.prepare('INSERT INTO component_definition (component_id, version, definition_sha256, body, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)')
    .run(definition.component_id, definition.version, definitionSha, JSON.stringify(definition), new Date().toISOString(), context.by === 'agent' ? 'Agent' : studio.user);
  return definition;
}

function componentTarget(entry: LibraryEntry, instance: ComponentInstance): Raw {
  const cable = entry.payload.cable_type as unknown as Raw & { cores: Raw[]; common_layers: Raw[] };
  const core = instance.target === 'core' ? cable.cores.find(item => item.id === instance.core_id) : null;
  const target = instance.semantic_role === 'conductor'
    ? asRecord(core?.conductor)
    : instance.target === 'core'
      ? asRecord((Array.isArray(core?.layers) ? core.layers : []).find(layer => asRecord(layer).role === instance.semantic_role))
      : asRecord((Array.isArray(cable.common_layers) ? cable.common_layers : []).find(layer => asRecord(layer).role === instance.semantic_role));
  if (!Object.keys(target).length) fail('COMPONENT_INSTANCE_MAPPING_FAILED', '组件实例无法映射回型号结构：' + instance.instance_id, 409);
  return target;
}

function updateAssembly(studio: Studio, params: {
  spec: string; version: number; expected_assembly_sha256: string;
  updates: { instance_id: string; material_ref?: string; dimensions_m?: Record<string, number>; manufacturing?: Record<string, string | number | boolean> }[];
}, context: Context): ComponentAssembly {
  const current = readAssembly(studio, params.spec, params.version);
  if (!current) fail('COMPONENT_ASSEMBLY_NOT_FOUND', '此型号版本尚无组件快照。', 404);
  if (current.assembly_sha256 !== params.expected_assembly_sha256) fail('COMPONENT_ASSEMBLY_MOVED', '组件装配已被其他操作更新；请重新读取后再编辑。', 409);
  const entry = studio.library.entry(params.spec, params.version);
  if (entry.content_sha256 !== current.source_content_sha256) fail('COMPONENT_SOURCE_MOVED', '型号内容摘要与组件快照不一致；拒绝修改。', 409);
  const seen = new Set<string>();
  const byId = new Map(current.instances.map(instance => [instance.instance_id, instance]));
  for (const update of params.updates) {
    if (seen.has(update.instance_id)) fail('COMPONENT_UPDATE_DUPLICATE', '同一组件实例不能在一次提交中重复修改。');
    seen.add(update.instance_id);
    const instance = byId.get(update.instance_id);
    if (!instance) fail('COMPONENT_INSTANCE_UNKNOWN', '组件实例不存在：' + update.instance_id, 404);
    if (update.material_ref && !entry.payload.materials.some(material => material.id === update.material_ref)) {
      fail('COMPONENT_MATERIAL_MISSING', '新材料引用不属于当前型号版本：' + update.material_ref);
    }
    for (const [key, value] of Object.entries(update.dimensions_m ?? {})) {
      if (!EDITABLE_DIMENSIONS.has(key) || !Number.isFinite(value) || value <= 0 || value >= 10) {
        fail('COMPONENT_DIMENSION_INVALID', '尺寸 ' + key + ' 必须是已支持的正 SI 尺寸。');
      }
    }
    for (const [key, value] of Object.entries(update.manufacturing ?? {})) {
      if (!EDITABLE_MANUFACTURING.has(key)) fail('COMPONENT_MANUFACTURING_LOCKED', '制造字段 ' + key + ' 属于组件类型或几何能力，不能在此处修改。');
      if (typeof value === 'number' && !Number.isFinite(value)) fail('COMPONENT_MANUFACTURING_INVALID', '制造参数 ' + key + ' 必须是有限数值。');
      if (key === 'wire_count' || key === 'tape_count' || key === 'reverse_binder_count') {
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) fail('COMPONENT_MANUFACTURING_INVALID', key + ' 必须为正整数。');
      }
      if (key === 'lay_direction' && value !== 'left' && value !== 'right') fail('COMPONENT_MANUFACTURING_INVALID', 'lay_direction 仅允许 left/right。');
      if (key === 'overlap' && (typeof value !== 'number' || value < 0 || value >= 1)) fail('COMPONENT_MANUFACTURING_INVALID', 'overlap 必须在 [0,1) 范围内。');
      if (key === 'lay_factor' && (typeof value !== 'number' || value < 1)) fail('COMPONENT_MANUFACTURING_INVALID', 'lay_factor 不得小于 1。');
      if (key === 'insulated_wires' && typeof value !== 'boolean') fail('COMPONENT_MANUFACTURING_INVALID', 'insulated_wires 必须为布尔值。');
    }
    const materialChanged = Boolean(update.material_ref && update.material_ref !== instance.material_ref);
    const dimensionsChanged = Object.entries(update.dimensions_m ?? {}).some(([key, value]) => instance.dimensions_m[key] !== value);
    const manufacturingChanged = Object.entries(update.manufacturing ?? {}).some(([key, value]) => instance.manufacturing[key] !== value);
    if (!materialChanged && !dimensionsChanged && !manufacturingChanged) {
      fail('COMPONENT_UPDATE_EMPTY', '组件修改没有产生材料、尺寸或制造参数变化。');
    }
  }
  const newDefinitions = new Map<string, ComponentDefinition>();
  const instances = current.instances.map(instance => {
    const update = params.updates.find(item => item.instance_id === instance.instance_id);
    if (!update) return instance;
    let next: ComponentInstance = {
      ...instance,
      dimensions_m: { ...instance.dimensions_m, ...(update.dimensions_m ?? {}) },
      manufacturing: { ...instance.manufacturing, ...(update.manufacturing ?? {}) },
    };
    if (update.material_ref && update.material_ref !== instance.material_ref) {
      const definition = makeDefinition(instance.semantic_role, String(next.manufacturing.form ?? 'unspecified'), update.material_ref, next.manufacturing);
      newDefinitions.set(definition.component_id + '@' + definition.version, definition);
      next = { ...next, component_id: definition.component_id, component_version: definition.version,
        material_ref: update.material_ref, definition_digest: digest(definition) };
    }
    return next;
  });
  const createdAt = new Date().toISOString();
  const revision = current.revision + 1;
  const base = {
    ...current, assembly_id: 'assembly/' + slug(params.spec) + '-v' + params.version + '-r' + revision,
    revision, instances, created_at: createdAt, created_by: context.by === 'agent' ? 'Agent' : studio.user,
  };
  const assembly: ComponentAssembly = { ...base, assembly_sha256: digest(base) };
  const db = studio.library.db;
  db.transaction(() => {
    for (const definition of newDefinitions.values()) {
      const definitionSha = digest(definition);
      const existing = db.prepare('SELECT definition_sha256 FROM component_definition WHERE component_id = ? AND version = ?')
        .get(definition.component_id, definition.version) as { definition_sha256: string } | undefined;
      if (existing && existing.definition_sha256 !== definitionSha) fail('COMPONENT_VERSION_CONFLICT', '组件定义版本不可覆盖：' + definition.component_id + '@' + definition.version, 409);
      if (!existing) db.prepare('INSERT INTO component_definition (component_id, version, definition_sha256, body, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)')
        .run(definition.component_id, definition.version, definitionSha, JSON.stringify(definition), assembly.created_at, assembly.created_by);
    }
    db.prepare('INSERT INTO component_assembly (assembly_id, spec_id, spec_version, revision, source_content_sha256, assembly_sha256, body, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(assembly.assembly_id, assembly.spec_id, assembly.spec_version, assembly.revision, assembly.source_content_sha256,
        assembly.assembly_sha256, JSON.stringify(assembly), assembly.created_at, assembly.created_by);
  })();
  return assembly;
}

function applyAssembly(entry: LibraryEntry, assembly: ComponentAssembly): LibraryEntry {
  const copy = JSON.parse(JSON.stringify(entry)) as LibraryEntry;
  for (const instance of assembly.instances) {
    const target = componentTarget(copy, instance);
    if (!copy.payload.materials.some(material => material.id === instance.material_ref)) fail('COMPONENT_MATERIAL_MISSING', '组件引用的材料不属于当前型号版本：' + instance.material_ref);
    Object.assign(target, instance.dimensions_m, instance.manufacturing, { material: instance.material_ref });
  }
  return copy;
}

function structureValuesFromAssembly(entry: LibraryEntry, assembly: ComponentAssembly): Record<string, number> {
  const values: Record<string, number> = {};
  const put = (field: string, value: number, scale: number) => {
    const tableValue = value * scale;
    if (!Number.isFinite(tableValue) || tableValue <= 0) fail('COMPONENT_PUBLISH_VALUE_INVALID', '组件参数无法转换为有效结构表数值：' + field);
    if (field in values && Math.abs(values[field] - tableValue) > 1e-9) {
      fail('COMPONENT_PUBLISH_NONUNIFORM', '多个线芯的 ' + field + ' 不一致；当前型号结构表无法表达逐芯差异。');
    }
    values[field] = tableValue;
  };
  for (const instance of assembly.instances) {
    const original = componentTarget(entry, instance);
    if (instance.material_ref !== original.material) fail('COMPONENT_PUBLISH_MATERIAL_UNSUPPORTED', '产品型号修订接口尚不能更换材料；材料变更保留在组件装配草稿中，未发布为型号版本。');
    const dimensionField = (key: string): { field: string; scale: number } | null => {
      if (instance.semantic_role === 'conductor') {
        const fields: Record<string, { field: string; scale: number }> = {
          diameter: { field: 'conductor_diameter', scale: 1000 },
          nominal_area: { field: 'area', scale: 1e6 },
          wire_diameter: { field: 'conductor_wire_diameter', scale: 1000 },
        };
        return fields[key] ?? null;
      }
      if (instance.semantic_role === 'conductor_screen' && key === 'thickness') return { field: 'conductor_screen_thickness', scale: 1000 };
      if (instance.semantic_role === 'insulation' && key === 'thickness') return { field: 'insulation_thickness', scale: 1000 };
      if (instance.semantic_role === 'insulation_screen' && key === 'thickness') return { field: 'insulation_screen_thickness', scale: 1000 };
      if (instance.semantic_role === 'metallic_screen') {
        if (key === 'nominal_tape_thickness' || key === 'thickness') return { field: 'screen_tape_thickness', scale: 1000 };
        if (key === 'tape_width') return { field: 'screen_tape_width', scale: 1000 };
      }
      if (instance.semantic_role === 'binder' && key === 'thickness') return { field: 'binder_thickness', scale: 1000 };
      if (instance.semantic_role === 'bedding' && key === 'thickness') return { field: 'bedding_thickness', scale: 1000 };
      if (instance.semantic_role === 'oversheath' && key === 'thickness') return { field: 'oversheath_thickness', scale: 1000 };
      if (instance.semantic_role === 'armour') {
        if (instance.manufacturing.form === 'tape') {
          if (key === 'nominal_tape_thickness' || key === 'thickness') return { field: 'armour_tape_thickness', scale: 1000 };
          if (key === 'tape_width') return { field: 'armour_tape_width', scale: 1000 };
        }
        if (key === 'wire_diameter') return { field: 'armour_wire_diameter', scale: 1000 };
      }
      return null;
    };
    for (const [key, value] of Object.entries(instance.dimensions_m)) {
      if (original[key] === value) continue;
      const mapping = dimensionField(key);
      if (!mapping) fail('COMPONENT_PUBLISH_FIELD_UNSUPPORTED', '型号结构表不能表达组件字段 ' + instance.semantic_role + '.' + key + '；修订仍保留在组件装配中。');
      if (mapping.field === 'area') fail('COMPONENT_PUBLISH_IDENTITY_LOCKED', '标称截面属于型号身份，不能通过组件装配修改；请另建规格。');
      put(mapping.field, value, mapping.scale);
    }
    for (const [key, value] of Object.entries(instance.manufacturing)) {
      if (original[key] === value) continue;
      if (instance.semantic_role === 'conductor' && key === 'wire_count') put('conductor_wire_count', Number(value), 1);
      else if (instance.semantic_role === 'conductor' && key === 'r20') put('r20', Number(value), 1000);
      else if (instance.semantic_role === 'metallic_screen' && key === 'overlap') put('screen_tape_overlap', Number(value), 100);
      else if (instance.semantic_role === 'armour' && key === 'wire_count') put('armour_wire_count', Number(value), 1);
      else fail('COMPONENT_PUBLISH_FIELD_UNSUPPORTED', '型号结构表不能表达制造参数 ' + instance.semantic_role + '.' + key + '；修订仍保留在组件装配中。');
    }
  }
  if (!Object.keys(values).length) fail('COMPONENT_PUBLISH_UNCHANGED', '当前组件修订没有可发布到型号结构表的变化。');
  return values;
}

async function publishAssembly(studio: Studio, params: { spec: string; version: number; expected_assembly_sha256: string; note: string }, context: Context) {
  const assembly = readAssembly(studio, params.spec, params.version);
  if (!assembly) fail('COMPONENT_ASSEMBLY_NOT_FOUND', '此型号版本尚无组件快照。', 404);
  if (assembly.assembly_sha256 !== params.expected_assembly_sha256) fail('COMPONENT_ASSEMBLY_MOVED', '组件装配已更新；请重新读取后发布。', 409);
  const entry = studio.library.entry(params.spec, params.version);
  if (entry.content_sha256 !== assembly.source_content_sha256) fail('COMPONENT_SOURCE_MOVED', '型号内容摘要与组件快照不一致；拒绝发布。', 409);
  if (!params.note.trim()) fail('COMPONENT_PUBLISH_NOTE_REQUIRED', '请填写本次型号修订原因。');
  const revision = studio.operations.get('library.revise');
  if (!revision) fail('COMPONENT_PUBLISH_UNAVAILABLE', '型号版本修订操作不可用。', 503);
  const values = structureValuesFromAssembly(entry, assembly);
  const result = await revision.execute({ spec: params.spec, version: params.version, values, note: params.note.trim() }, context) as { version: { number: number } };
  const nextAssembly = importAssembly(studio, { spec: params.spec, version: result.version.number }, context);
  return { spec: params.spec, previous_version: params.version, version: result.version.number, assembly: nextAssembly };
}
function geometryDirectory(studio: Studio, assemblySha: string): string {
  return join(studio.home, 'component-cad', assemblySha);
}
function safeDirectory(path: string): void {
  const info = lstatSync(path);
  if (!info.isDirectory() || info.isSymbolicLink()) fail('COMPONENT_CAD_PATH_INVALID', '组件 CAD 缓存目录不是受信任的普通目录。', 409);
}
function readGeometry(studio: Studio, assemblySha: string): ComponentGeometry | null {
  const row = studio.library.db.prepare(
    'SELECT artifact_sha256, file_name FROM component_geometry WHERE assembly_sha256 = ? ORDER BY created_at DESC, artifact_sha256 DESC LIMIT 1',
  ).get(assemblySha) as { artifact_sha256: string; file_name: string } | undefined;
  if (!row) return null;
  if (!/^[a-f0-9]{64}\\.json$/.test(row.file_name)) fail('COMPONENT_CAD_PATH_INVALID', '组件 CAD 文件名无效。', 409);
  const directory = geometryDirectory(studio, assemblySha);
  safeDirectory(directory);
  const path = join(directory, row.file_name);
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 512 * 1024 * 1024) fail('COMPONENT_CAD_PATH_INVALID', '组件 CAD 工件不是受信任的普通文件或超过大小限制。', 409);
  const record = JSON.parse(readFileSync(path, 'utf-8')) as ComponentGeometry;
  const { artifact_sha256: artifact, ...base } = record;
  if (artifact !== row.artifact_sha256 || record.assembly_sha256 !== assemblySha || digest(base) !== artifact) {
    fail('COMPONENT_CAD_CORRUPT', '已保存的组件 CAD 工件摘要不匹配；未显示替代模型。', 409);
  }
  return record;
}
function saveGeometry(studio: Studio, record: ComponentGeometry): ComponentGeometry {
  const directory = geometryDirectory(studio, record.assembly_sha256);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  safeDirectory(directory);
  const fileName = `${record.artifact_sha256}.json`;
  const target = join(directory, fileName);
  if (!existsSync(target)) {
    const stage = join(directory, `.${fileName}.${randomBytes(8).toString('hex')}.part`);
    writeFileSync(stage, JSON.stringify(record), { flag: 'wx', mode: 0o600 });
    try { linkSync(stage, target); }
    catch (error) { if (!existsSync(target)) throw error; }
    finally { if (existsSync(stage)) unlinkSync(stage); }
  }
  studio.library.db.prepare('INSERT OR IGNORE INTO component_geometry (artifact_sha256, assembly_sha256, manifest_sha256, file_name, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(record.artifact_sha256, record.assembly_sha256, record.method.manifest_sha256, fileName, new Date().toISOString());
  return record;
}
async function buildGeometry(studio: Studio, assembly: ComponentAssembly, entry: LibraryEntry): Promise<ComponentGeometry> {
  const definitions = new Map(listDefinitions(studio).map(item => [`${item.component_id}@${item.version}`, item]));
  const unsupported = assembly.instances.map(instance => ({ instance, definition: definitions.get(`${instance.component_id}@${instance.component_version}`) }))
    .filter(({ instance, definition }) => !definition || definition.geometry_capability === 'not_implemented'
      || (instance.semantic_role === 'conductor' && !['solid_round', 'stranded_round', 'sectoral'].includes(String(instance.manufacturing.form)))
      || (instance.manufacturing.form === 'tape' && (instance.manufacturing.tape_application !== 'single_gap' && instance.manufacturing.tape_application !== 'two_tape_gap'
        || Number(instance.manufacturing.overlap ?? 0) > 0)));
  if (unsupported.length) {
    const names = unsupported.map(item => item.definition?.name ?? item.instance.component_id).join('、');
    fail('COMPONENT_GEOMETRY_UNSUPPORTED', `以下组件已登记但尚无真实 CAD 几何实现：${names}。未生成替代实体。`);
  }
  const materialized = applyAssembly(entry, assembly);
  const built = await studio.core.call<any>('product.geometry', { entry: materialized });
  const sourceLayers = built?.model?.layers;
  if (!Array.isArray(sourceLayers) || sourceLayers.length !== assembly.instances.length) {
    fail('COMPONENT_GEOMETRY_MAPPING_FAILED', 'CAD 实体层数与已锁定组件实例不一致，未发布模型。', 409);
  }
  const used = new Set<string>();
  const layers = sourceLayers.map((layer: Raw) => {
    const target = asRecord(layer.source_target);
    const match = assembly.instances.find(instance => !used.has(instance.instance_id)
      && instance.semantic_role === layer.role
      && (target.scope === 'core'
        ? instance.target === 'core' && instance.core_id === target.core_id
        : target.scope === 'common' && instance.target === 'common'));
    if (!match) fail('COMPONENT_GEOMETRY_MAPPING_FAILED', `CAD 层 ${String(layer.role)} 无法映射到稳定组件实例 UID。`, 409);
    used.add(match.instance_id);
    return { ...layer, component_uid: match.instance_id, component_instance_id: match.instance_id,
      component_id: match.component_id, component_version: match.component_version, definition_digest: match.definition_digest };
  });
  if (used.size !== assembly.instances.length) fail('COMPONENT_GEOMETRY_MAPPING_FAILED', '有组件实例没有对应的 BRep 实体层，未发布模型。', 409);
  const componentRegions = layers.map((layer: Raw) => ({
    uid: String(layer.component_uid), entity_uid: String(layer.entity), component_instance_id: String(layer.component_instance_id),
    component_id: String(layer.component_id), component_version: String(layer.component_version),
    definition_digest: String(layer.definition_digest), role: String(layer.role), material_ref: String(layer.material),
  }));
  const recordBase = {
    schema: 'cablesim.component-cad/1' as const,
    spec: entry.id, version: Number(entry.version), content_sha256: entry.content_sha256,
    assembly_id: assembly.assembly_id, assembly_sha256: assembly.assembly_sha256,
    method: built.method, warnings: built.warnings ?? [], environment: built.environment ?? {},
    model: { ...built.model, layers, component_regions: componentRegions, assembly_sha256: assembly.assembly_sha256 },
  };
  const record = { ...recordBase, artifact_sha256: digest(recordBase) } as ComponentGeometry;
  return saveGeometry(studio, record);
}

export function componentOperations(studio: Studio): Operation[] {
  ensureTables(studio);
  return [
    { id: 'components.catalog', title: '组件定义库', description: '读取已注册的、版本不可覆盖的电缆组件定义。定义只提供语义与能力声明，不会伪造尺寸或制造参数。',
      kind: 'read', parameters: obj({}), execute: async (): Promise<ComponentCatalog> => ({ roles: ROLE_TEMPLATES, definitions: listDefinitions(studio) }) },
    { id: 'components.definition.register', title: '注册新的电缆组件定义版本', description: '注册带有明确材料、SI 尺寸、制造参数、来源和核验状态的组件定义；同一组件版本不可覆盖，升级必须使用新语义版本。',
      kind: 'write', human_only: true, parameters: definitionInput,
      review: async (params: { component_id: string; version: string; name: string; material_ref: string; source: { reference: string } }) => ({
        title: '注册组件 ' + params.name + ' · ' + params.component_id + '@' + params.version,
        changes: [{ part: 'component', field: 'material_ref', label: '材料引用', before: '—', after: params.material_ref },
          { part: 'component', field: 'source', label: '数据来源', before: '—', after: params.source.reference }],
      }),
      execute: async (params: Parameters<typeof registerDefinition>[1], context: Context) => registerDefinition(studio, params, context) },
    { id: 'components.assembly.get', title: '读取组件装配快照', description: '读取绑定到精确型号版本的不可变组件装配与来源摘要。',
      kind: 'read', parameters: exact, execute: async (params: { spec: string; version: number }) => readAssembly(studio, params.spec, params.version) },
    { id: 'components.assembly.import', title: '从型号版本建立组件快照', description: '把已保存型号中的导体、绝缘、屏蔽、护套、填充和铠装映射为版本锁定组件实例；来源与原型号内容摘要一并保存，不修改原型号。',
      kind: 'write', human_only: true, parameters: selected,
      review: async (params: { spec: string; version?: number }) => ({ title: `从 ${params.spec} 建立组件装配快照`, changes: [], ...(params.version ? { version: params.version } : {}) }),
      execute: async (params: { spec: string; version?: number }, context: Context) => importAssembly(studio, params, context) },
    { id: 'components.assembly.update', title: '修改组件尺寸、材料与制造参数', description: '基于当前组件快照创建新的不可变装配修订。只允许修改白名单 SI 尺寸、材料引用和制造参数，不改写原型号版本或既有装配。',
      kind: 'write', human_only: true, parameters: assemblyUpdateInput,
      review: async (params: { spec: string; version: number }) => ({ title: '修改 ' + params.spec + ' 第 ' + params.version + ' 版的组件装配', changes: [], version: params.version }),
      execute: async (params: Parameters<typeof updateAssembly>[1], context: Context) => updateAssembly(studio, params, context) },
    { id: 'components.assembly.publish', title: '发布组件修订为型号新版本', description: '仅把可映射到原结构表字段的尺寸/制造参数提交给既有型号修订流程；重新校验后生成新草稿型号版本，并为新版本建立组件快照。材料变更或结构表不能表达的参数会明确拒绝。',
      kind: 'write', human_only: true, parameters: publishInput,
      review: async (params: { spec: string; version: number }) => ({ title: '将组件装配修订发布为 ' + params.spec + ' 的新型号版本', changes: [], version: params.version }),
      execute: async (params: { spec: string; version: number; expected_assembly_sha256: string; note: string }, context: Context) => publishAssembly(studio, params, context) },
    { id: 'components.geometry', title: '生成组件关联 CAD', description: '对已保存组件快照调用现有 CadQuery/OpenCASCADE 几何插件，将每个 BRep 实体层绑定到稳定 component UID，并保存不可变 STEP/CAD 工件。未实现的结构明确拒绝。',
      kind: 'run', human_only: true, parameters: geometryInput,
      execute: async (params: { spec: string; version: number; force?: boolean }) => {
        const assembly = readAssembly(studio, params.spec, params.version);
        if (!assembly) fail('COMPONENT_ASSEMBLY_NOT_FOUND', '请先为此型号版本建立组件快照。', 404);
        const entry = studio.library.entry(params.spec, params.version);
        if (entry.content_sha256 !== assembly.source_content_sha256) fail('COMPONENT_SOURCE_MOVED', '型号内容摘要与组件快照不一致；拒绝用其他版本替代。', 409);
        if (!params.force) {
          const saved = readGeometry(studio, assembly.assembly_sha256);
          if (saved) return saved;
        }
        return buildGeometry(studio, assembly, entry);
      } },
    { id: 'components.geometry.get', title: '读取已保存组件 CAD', description: '只读取与组件装配摘要绑定且通过 SHA-256 校验的 CAD/STEP 工件。',
      kind: 'read', parameters: exact, execute: async (params: { spec: string; version: number }) => {
        const assembly = readAssembly(studio, params.spec, params.version);
        return assembly ? readGeometry(studio, assembly.assembly_sha256) : null;
      } },
  ];
}
 }), note: str({ minLength: 1, maxLength: 400 }) });
const definitionInput = obj({
  component_id: str({ pattern: '^component/[a-z0-9][a-z0-9._/-]{1,100}

function fail(code: string, message: string, status = 422): never {
  throw new StudioError({ code, message }, status);
}
function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90) || 'component';
}
function asRecord(value: unknown): Raw {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Raw : {};
}
function scalarProperties(source: Raw, excluded: Set<string>): Record<string, string | number | boolean> {
  const result: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(source)) {
    if (excluded.has(key) || value === null || value === undefined) continue;
    if (typeof value === 'string' || typeof value === 'boolean') result[key] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) result[key] = value;
  }
  return result;
}
function dimensions(source: Raw, keys: string[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 10) result[key] = value;
  }
  return result;
}
function familyFor(role: string): ComponentDefinition['family'] {
  if (role === 'conductor') return 'electrical';
  if (['metallic_screen', 'metallic_sheath', 'armour'].includes(role)) return 'metallic';
  if (role === 'filler') return 'filling';
  if (role === 'water_blocking') return 'barrier';
  if (['binder', 'tape'].includes(role)) return 'mechanical';
  return 'polymer';
}
function capabilityFor(role: string, form: string, raw: Raw): GeometryCapability {
  if (role === 'conductor') {
    if (form === 'stranded_round') return 'helical_wire';
    if (form === 'sectoral') return 'explicit_profile';
    if (form === 'solid_round') return 'solid_round';
    return 'not_implemented';
  }
  if (form === 'corrugated') return 'not_implemented';
  if (form === 'wires') return 'helical_wire';
  if (form === 'tape') {
    if (raw.tape_application === 'two_tape_gap' && role === 'armour') return 'two_tape';
    if (raw.tape_application === 'single_gap' && raw.overlap == null && role !== 'armour') return 'helical_tape';
    return 'not_implemented';
  }
  if (role === 'armour' || role === 'binder' || (role === 'metallic_sheath' && form !== 'smooth')) return 'not_implemented';
  if (role === 'metallic_screen' && form !== 'smooth') return 'not_implemented';
  if (role === 'filler') return 'profile_offset';
  if (form === 'smooth' || form === 'unspecified') return 'concentric_layer';
  return 'not_implemented';
}
function makeDefinition(role: string, form: string, material: string, raw: Raw): ComponentDefinition {
  const capability = capabilityFor(role, form, raw);
  const notes = capability === 'not_implemented'
    ? ['已登记语义组件；当前 CAD 内核不支持此几何，生成时将明确拒绝，不会生成替代实体。']
    : form === 'stranded_round_compacted'
      ? ['当前 CAD 按设计外径包络表示，不代表真实压实单丝接触形态。']
      : form === 'segmental'
        ? ['当前 CAD 按设计外径包络表示，未建分割缝。']
        : form === 'unspecified' && role === 'conductor'
          ? ['仅表示已声明外径包络；单丝构造未指定，不代表真实绞线实体。'] : [];
  const definition: ComponentDefinition = {
    schema_version: 'cablesim.component-definition/1',
    component_id: 'component/' + slug(role + '-' + form + '-' + (typeof raw.tape_application === 'string' ? raw.tape_application : '') + '-' + material),
    version: '1.0.0', name: `${ROLE_LABELS[role] ?? role} · ${form}`.slice(0, 120),
    family: familyFor(role), semantic_role: role as ComponentRole, geometry_capability: capability,
    material_ref: material, dimensions_m: {}, manufacturing: {}, source: SOURCE,
    verification: 'unverified', notes,
  };
  return definition;
}
function buildAssembly(entry: LibraryEntry, revision: number, actor: string): { assembly: ComponentAssembly; definitions: DefinitionMap } {
  const cable = entry.payload.cable_type as unknown as Raw & { id: string; construction: ComponentAssembly['construction']; cores: Raw[]; common_layers: Raw[] };
  const materials = new Set(entry.payload.materials.map(item => item.id));
  const definitions: DefinitionMap = new Map();
  const instances: ComponentInstance[] = [];
  const add = (rawValue: unknown, role: string, target: 'core' | 'common', coreId: string | null) => {
    const raw = asRecord(rawValue);
    const material = raw.material;
    if (typeof material !== 'string' || !materials.has(material)) fail('COMPONENT_MATERIAL_MISSING', `${role} 的材料引用缺失或不属于此型号版本。`);
    const form = typeof raw.form === 'string' ? raw.form : 'unspecified';
    const definition = makeDefinition(role, form, material, raw);
    const key = `${definition.component_id}@${definition.version}`;
    definitions.set(key, definition);
    const keys = role === 'conductor'
      ? ['diameter', 'nominal_area', 'wire_diameter', 'lay_length', 'mean_wire_diameter']
      : ['thickness', 'corrugation_depth', 'corrugation_pitch', 'wire_diameter', 'lay_length', 'tape_width',
          'nominal_tape_thickness', 'minimum_thickness', 'maximum_thickness', 'mean_thickness', 'mean_wire_diameter',
          'screen_inner_diameter', 'minimum_tape_thickness', 'reverse_binder_width'];
    const dims = dimensions(raw, keys);
    const manufacturing = scalarProperties(raw, new Set(['role', 'material', ...keys]));
    const instance: ComponentInstance = {
      schema_version: 'cablesim.component-instance/1',
      instance_id: `component-instance/${slug(`${entry.id}-v${entry.version}-${target}-${coreId ?? 'common'}-${role}`)}`,
      component_id: definition.component_id, component_version: definition.version,
      semantic_role: role as ComponentRole, target, core_id: coreId,
      material_ref: material, dimensions_m: dims, manufacturing, source: SOURCE,
      definition_digest: digest(definition),
    };
    instances.push(instance);
  };
  if (!Array.isArray(cable.cores) || cable.cores.length < 1 || cable.cores.length > 16) fail('COMPONENT_CORE_COUNT', '组件装配仅接受 1–16 个明确定位的线芯。');
  for (const coreValue of cable.cores) {
    const core = asRecord(coreValue);
    const coreId = typeof core.id === 'string' ? core.id : '';
    if (!coreId) fail('COMPONENT_CORE_ID', '组件装配缺少稳定线芯 ID。');
    add(core.conductor, 'conductor', 'core', coreId);
    const layers = Array.isArray(core.layers) ? core.layers : [];
    for (const layer of layers) add(layer, String(asRecord(layer).role ?? ''), 'core', coreId);
  }
  for (const layer of cable.common_layers ?? []) add(layer, String(asRecord(layer).role ?? ''), 'common', null);
  const corePositions = cable.cores.map(value => {
    const core = asRecord(value);
    return { core_id: String(core.id), x_m: typeof core.x === 'number' ? core.x : 0, z_m: typeof core.z === 'number' ? core.z : 0 };
  });
  const createdAt = new Date().toISOString();
  const base = {
    schema_version: 'cablesim.component-assembly/1' as const,
    assembly_id: `assembly/${slug(entry.id)}-v${Number(entry.version)}-r${revision}`,
    spec_id: entry.id, spec_version: Number(entry.version), revision,
    source_content_sha256: entry.content_sha256,
    source_reference: (entry.source || '来源未提供').slice(0, 4000),
    construction: cable.construction, core_positions: corePositions, instances,
    created_at: createdAt, created_by: actor.slice(0, 120),
  };
  return { assembly: { ...base, assembly_sha256: digest(base) }, definitions };
}
function ensureTables(studio: Studio): void { studio.library.db.exec(TABLES); }
function listDefinitions(studio: Studio): ComponentDefinition[] {
  const rows = studio.library.db.prepare('SELECT body FROM component_definition ORDER BY component_id, version').all() as { body: string }[];
  return rows.map(row => JSON.parse(row.body) as ComponentDefinition);
}
function readAssembly(studio: Studio, spec: string, version: number): ComponentAssembly | null {
  const row = studio.library.db.prepare(
    'SELECT body FROM component_assembly WHERE spec_id = ? AND spec_version = ? ORDER BY revision DESC LIMIT 1',
  ).get(spec, version) as { body: string } | undefined;
  return row ? JSON.parse(row.body) as ComponentAssembly : null;
}
function importAssembly(studio: Studio, params: { spec: string; version?: number }, context: Context): ComponentAssembly {
  const entry = studio.library.entry(params.spec, params.version === undefined ? undefined : params.version);
  const version = Number(entry.version);
  const db = studio.library.db;
  const tx = db.transaction(() => {
    const old = db.prepare('SELECT body, source_content_sha256 FROM component_assembly WHERE spec_id = ? AND spec_version = ? ORDER BY revision DESC LIMIT 1')
      .get(entry.id, version) as { body: string; source_content_sha256: string } | undefined;
    if (old) {
      if (old.source_content_sha256 !== entry.content_sha256) fail('COMPONENT_SOURCE_MOVED', '组件装配已绑定其他型号内容摘要；不能覆盖原快照。', 409);
      return JSON.parse(old.body) as ComponentAssembly;
    }
    const next = db.prepare('SELECT COALESCE(MAX(revision), 0) + 1 AS revision FROM component_assembly WHERE spec_id = ? AND spec_version = ?')
      .get(entry.id, version) as { revision: number };
    const { assembly, definitions } = buildAssembly(entry, next.revision, context.by === 'agent' ? 'Agent' : studio.user);
    for (const definition of definitions.values()) {
      const definitionSha = digest(definition);
      const existing = db.prepare('SELECT definition_sha256 FROM component_definition WHERE component_id = ? AND version = ?')
        .get(definition.component_id, definition.version) as { definition_sha256: string } | undefined;
      if (existing && existing.definition_sha256 !== definitionSha) fail('COMPONENT_VERSION_CONFLICT', `组件版本不可覆盖：${definition.component_id}@${definition.version}`, 409);
      if (!existing) db.prepare('INSERT INTO component_definition (component_id, version, definition_sha256, body, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)')
        .run(definition.component_id, definition.version, definitionSha, JSON.stringify(definition), assembly.created_at, assembly.created_by);
    }
    db.prepare('INSERT INTO component_assembly (assembly_id, spec_id, spec_version, revision, source_content_sha256, assembly_sha256, body, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(assembly.assembly_id, assembly.spec_id, assembly.spec_version, assembly.revision, assembly.source_content_sha256,
        assembly.assembly_sha256, JSON.stringify(assembly), assembly.created_at, assembly.created_by);
    return assembly;
  });
  return tx();
}

const EDITABLE_DIMENSIONS = new Set(DIMENSION_KEYS);
const EDITABLE_MANUFACTURING = new Set([
  'wire_count', 'lay_direction', 'tape_count', 'overlap', 'lay_factor', 'tape_gap',
  'reverse_binder_count', 'insulated_wires', 'minimum_overlap',
]);

function componentTarget(entry: LibraryEntry, instance: ComponentInstance): Raw {
  const cable = entry.payload.cable_type as unknown as Raw & { cores: Raw[]; common_layers: Raw[] };
  const core = instance.target === 'core' ? cable.cores.find(item => item.id === instance.core_id) : null;
  const target = instance.semantic_role === 'conductor'
    ? asRecord(core?.conductor)
    : instance.target === 'core'
      ? asRecord((Array.isArray(core?.layers) ? core.layers : []).find(layer => asRecord(layer).role === instance.semantic_role))
      : asRecord((Array.isArray(cable.common_layers) ? cable.common_layers : []).find(layer => asRecord(layer).role === instance.semantic_role));
  if (!Object.keys(target).length) fail('COMPONENT_INSTANCE_MAPPING_FAILED', '组件实例无法映射回型号结构：' + instance.instance_id, 409);
  return target;
}

function updateAssembly(studio: Studio, params: {
  spec: string; version: number; expected_assembly_sha256: string;
  updates: { instance_id: string; material_ref?: string; dimensions_m?: Record<string, number>; manufacturing?: Record<string, string | number | boolean> }[];
}, context: Context): ComponentAssembly {
  const current = readAssembly(studio, params.spec, params.version);
  if (!current) fail('COMPONENT_ASSEMBLY_NOT_FOUND', '此型号版本尚无组件快照。', 404);
  if (current.assembly_sha256 !== params.expected_assembly_sha256) fail('COMPONENT_ASSEMBLY_MOVED', '组件装配已被其他操作更新；请重新读取后再编辑。', 409);
  const entry = studio.library.entry(params.spec, params.version);
  if (entry.content_sha256 !== current.source_content_sha256) fail('COMPONENT_SOURCE_MOVED', '型号内容摘要与组件快照不一致；拒绝修改。', 409);
  const seen = new Set<string>();
  const byId = new Map(current.instances.map(instance => [instance.instance_id, instance]));
  for (const update of params.updates) {
    if (seen.has(update.instance_id)) fail('COMPONENT_UPDATE_DUPLICATE', '同一组件实例不能在一次提交中重复修改。');
    seen.add(update.instance_id);
    const instance = byId.get(update.instance_id);
    if (!instance) fail('COMPONENT_INSTANCE_UNKNOWN', '组件实例不存在：' + update.instance_id, 404);
    if (update.material_ref && !entry.payload.materials.some(material => material.id === update.material_ref)) {
      fail('COMPONENT_MATERIAL_MISSING', '新材料引用不属于当前型号版本：' + update.material_ref);
    }
    for (const [key, value] of Object.entries(update.dimensions_m ?? {})) {
      if (!EDITABLE_DIMENSIONS.has(key) || !Number.isFinite(value) || value <= 0 || value >= 10) {
        fail('COMPONENT_DIMENSION_INVALID', '尺寸 ' + key + ' 必须是已支持的正 SI 尺寸。');
      }
    }
    for (const [key, value] of Object.entries(update.manufacturing ?? {})) {
      if (!EDITABLE_MANUFACTURING.has(key)) fail('COMPONENT_MANUFACTURING_LOCKED', '制造字段 ' + key + ' 属于组件类型或几何能力，不能在此处修改。');
      if (typeof value === 'number' && !Number.isFinite(value)) fail('COMPONENT_MANUFACTURING_INVALID', '制造参数 ' + key + ' 必须是有限数值。');
      if (key === 'wire_count' || key === 'tape_count' || key === 'reverse_binder_count') {
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) fail('COMPONENT_MANUFACTURING_INVALID', key + ' 必须为正整数。');
      }
      if (key === 'lay_direction' && value !== 'left' && value !== 'right') fail('COMPONENT_MANUFACTURING_INVALID', 'lay_direction 仅允许 left/right。');
      if (key === 'overlap' && (typeof value !== 'number' || value < 0 || value >= 1)) fail('COMPONENT_MANUFACTURING_INVALID', 'overlap 必须在 [0,1) 范围内。');
      if (key === 'lay_factor' && (typeof value !== 'number' || value < 1)) fail('COMPONENT_MANUFACTURING_INVALID', 'lay_factor 不得小于 1。');
      if (key === 'insulated_wires' && typeof value !== 'boolean') fail('COMPONENT_MANUFACTURING_INVALID', 'insulated_wires 必须为布尔值。');
    }
    const materialChanged = Boolean(update.material_ref && update.material_ref !== instance.material_ref);
    const dimensionsChanged = Object.entries(update.dimensions_m ?? {}).some(([key, value]) => instance.dimensions_m[key] !== value);
    const manufacturingChanged = Object.entries(update.manufacturing ?? {}).some(([key, value]) => instance.manufacturing[key] !== value);
    if (!materialChanged && !dimensionsChanged && !manufacturingChanged) {
      fail('COMPONENT_UPDATE_EMPTY', '组件修改没有产生材料、尺寸或制造参数变化。');
    }
  }
  const newDefinitions = new Map<string, ComponentDefinition>();
  const instances = current.instances.map(instance => {
    const update = params.updates.find(item => item.instance_id === instance.instance_id);
    if (!update) return instance;
    let next: ComponentInstance = {
      ...instance,
      dimensions_m: { ...instance.dimensions_m, ...(update.dimensions_m ?? {}) },
      manufacturing: { ...instance.manufacturing, ...(update.manufacturing ?? {}) },
    };
    if (update.material_ref && update.material_ref !== instance.material_ref) {
      const definition = makeDefinition(instance.semantic_role, String(next.manufacturing.form ?? 'unspecified'), update.material_ref, next.manufacturing);
      newDefinitions.set(definition.component_id + '@' + definition.version, definition);
      next = { ...next, component_id: definition.component_id, component_version: definition.version,
        material_ref: update.material_ref, definition_digest: digest(definition) };
    }
    return next;
  });
  const createdAt = new Date().toISOString();
  const revision = current.revision + 1;
  const base = {
    ...current, assembly_id: 'assembly/' + slug(params.spec) + '-v' + params.version + '-r' + revision,
    revision, instances, created_at: createdAt, created_by: context.by === 'agent' ? 'Agent' : studio.user,
  };
  const assembly: ComponentAssembly = { ...base, assembly_sha256: digest(base) };
  const db = studio.library.db;
  db.transaction(() => {
    for (const definition of newDefinitions.values()) {
      const definitionSha = digest(definition);
      const existing = db.prepare('SELECT definition_sha256 FROM component_definition WHERE component_id = ? AND version = ?')
        .get(definition.component_id, definition.version) as { definition_sha256: string } | undefined;
      if (existing && existing.definition_sha256 !== definitionSha) fail('COMPONENT_VERSION_CONFLICT', '组件定义版本不可覆盖：' + definition.component_id + '@' + definition.version, 409);
      if (!existing) db.prepare('INSERT INTO component_definition (component_id, version, definition_sha256, body, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)')
        .run(definition.component_id, definition.version, definitionSha, JSON.stringify(definition), assembly.created_at, assembly.created_by);
    }
    db.prepare('INSERT INTO component_assembly (assembly_id, spec_id, spec_version, revision, source_content_sha256, assembly_sha256, body, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(assembly.assembly_id, assembly.spec_id, assembly.spec_version, assembly.revision, assembly.source_content_sha256,
        assembly.assembly_sha256, JSON.stringify(assembly), assembly.created_at, assembly.created_by);
  })();
  return assembly;
}

function applyAssembly(entry: LibraryEntry, assembly: ComponentAssembly): LibraryEntry {
  const copy = JSON.parse(JSON.stringify(entry)) as LibraryEntry;
  for (const instance of assembly.instances) {
    const target = componentTarget(copy, instance);
    if (!copy.payload.materials.some(material => material.id === instance.material_ref)) fail('COMPONENT_MATERIAL_MISSING', '组件引用的材料不属于当前型号版本：' + instance.material_ref);
    Object.assign(target, instance.dimensions_m, instance.manufacturing, { material: instance.material_ref });
  }
  return copy;
}

function structureValuesFromAssembly(entry: LibraryEntry, assembly: ComponentAssembly): Record<string, number> {
  const values: Record<string, number> = {};
  const put = (field: string, value: number, scale: number) => {
    const tableValue = value * scale;
    if (!Number.isFinite(tableValue) || tableValue <= 0) fail('COMPONENT_PUBLISH_VALUE_INVALID', '组件参数无法转换为有效结构表数值：' + field);
    if (field in values && Math.abs(values[field] - tableValue) > 1e-9) {
      fail('COMPONENT_PUBLISH_NONUNIFORM', '多个线芯的 ' + field + ' 不一致；当前型号结构表无法表达逐芯差异。');
    }
    values[field] = tableValue;
  };
  for (const instance of assembly.instances) {
    const original = componentTarget(entry, instance);
    if (instance.material_ref !== original.material) fail('COMPONENT_PUBLISH_MATERIAL_UNSUPPORTED', '产品型号修订接口尚不能更换材料；材料变更保留在组件装配草稿中，未发布为型号版本。');
    const dimensionField = (key: string): { field: string; scale: number } | null => {
      if (instance.semantic_role === 'conductor') {
        const fields: Record<string, { field: string; scale: number }> = {
          diameter: { field: 'conductor_diameter', scale: 1000 },
          nominal_area: { field: 'area', scale: 1e6 },
          wire_diameter: { field: 'conductor_wire_diameter', scale: 1000 },
        };
        return fields[key] ?? null;
      }
      if (instance.semantic_role === 'conductor_screen' && key === 'thickness') return { field: 'conductor_screen_thickness', scale: 1000 };
      if (instance.semantic_role === 'insulation' && key === 'thickness') return { field: 'insulation_thickness', scale: 1000 };
      if (instance.semantic_role === 'insulation_screen' && key === 'thickness') return { field: 'insulation_screen_thickness', scale: 1000 };
      if (instance.semantic_role === 'metallic_screen') {
        if (key === 'nominal_tape_thickness' || key === 'thickness') return { field: 'screen_tape_thickness', scale: 1000 };
        if (key === 'tape_width') return { field: 'screen_tape_width', scale: 1000 };
      }
      if (instance.semantic_role === 'binder' && key === 'thickness') return { field: 'binder_thickness', scale: 1000 };
      if (instance.semantic_role === 'bedding' && key === 'thickness') return { field: 'bedding_thickness', scale: 1000 };
      if (instance.semantic_role === 'oversheath' && key === 'thickness') return { field: 'oversheath_thickness', scale: 1000 };
      if (instance.semantic_role === 'armour') {
        if (instance.manufacturing.form === 'tape') {
          if (key === 'nominal_tape_thickness' || key === 'thickness') return { field: 'armour_tape_thickness', scale: 1000 };
          if (key === 'tape_width') return { field: 'armour_tape_width', scale: 1000 };
        }
        if (key === 'wire_diameter') return { field: 'armour_wire_diameter', scale: 1000 };
      }
      return null;
    };
    for (const [key, value] of Object.entries(instance.dimensions_m)) {
      if (original[key] === value) continue;
      const mapping = dimensionField(key);
      if (!mapping) fail('COMPONENT_PUBLISH_FIELD_UNSUPPORTED', '型号结构表不能表达组件字段 ' + instance.semantic_role + '.' + key + '；修订仍保留在组件装配中。');
      if (mapping.field === 'area') fail('COMPONENT_PUBLISH_IDENTITY_LOCKED', '标称截面属于型号身份，不能通过组件装配修改；请另建规格。');
      put(mapping.field, value, mapping.scale);
    }
    for (const [key, value] of Object.entries(instance.manufacturing)) {
      if (original[key] === value) continue;
      if (instance.semantic_role === 'conductor' && key === 'wire_count') put('conductor_wire_count', Number(value), 1);
      else if (instance.semantic_role === 'conductor' && key === 'r20') put('r20', Number(value), 1000);
      else if (instance.semantic_role === 'metallic_screen' && key === 'overlap') put('screen_tape_overlap', Number(value), 100);
      else if (instance.semantic_role === 'armour' && key === 'wire_count') put('armour_wire_count', Number(value), 1);
      else fail('COMPONENT_PUBLISH_FIELD_UNSUPPORTED', '型号结构表不能表达制造参数 ' + instance.semantic_role + '.' + key + '；修订仍保留在组件装配中。');
    }
  }
  if (!Object.keys(values).length) fail('COMPONENT_PUBLISH_UNCHANGED', '当前组件修订没有可发布到型号结构表的变化。');
  return values;
}

async function publishAssembly(studio: Studio, params: { spec: string; version: number; expected_assembly_sha256: string; note: string }, context: Context) {
  const assembly = readAssembly(studio, params.spec, params.version);
  if (!assembly) fail('COMPONENT_ASSEMBLY_NOT_FOUND', '此型号版本尚无组件快照。', 404);
  if (assembly.assembly_sha256 !== params.expected_assembly_sha256) fail('COMPONENT_ASSEMBLY_MOVED', '组件装配已更新；请重新读取后发布。', 409);
  const entry = studio.library.entry(params.spec, params.version);
  if (entry.content_sha256 !== assembly.source_content_sha256) fail('COMPONENT_SOURCE_MOVED', '型号内容摘要与组件快照不一致；拒绝发布。', 409);
  if (!params.note.trim()) fail('COMPONENT_PUBLISH_NOTE_REQUIRED', '请填写本次型号修订原因。');
  const revision = studio.operations.get('library.revise');
  if (!revision) fail('COMPONENT_PUBLISH_UNAVAILABLE', '型号版本修订操作不可用。', 503);
  const values = structureValuesFromAssembly(entry, assembly);
  const result = await revision.execute({ spec: params.spec, version: params.version, values, note: params.note.trim() }, context) as { version: { number: number } };
  const nextAssembly = importAssembly(studio, { spec: params.spec, version: result.version.number }, context);
  return { spec: params.spec, previous_version: params.version, version: result.version.number, assembly: nextAssembly };
}
function geometryDirectory(studio: Studio, assemblySha: string): string {
  return join(studio.home, 'component-cad', assemblySha);
}
function safeDirectory(path: string): void {
  const info = lstatSync(path);
  if (!info.isDirectory() || info.isSymbolicLink()) fail('COMPONENT_CAD_PATH_INVALID', '组件 CAD 缓存目录不是受信任的普通目录。', 409);
}
function readGeometry(studio: Studio, assemblySha: string): ComponentGeometry | null {
  const row = studio.library.db.prepare(
    'SELECT artifact_sha256, file_name FROM component_geometry WHERE assembly_sha256 = ? ORDER BY created_at DESC, artifact_sha256 DESC LIMIT 1',
  ).get(assemblySha) as { artifact_sha256: string; file_name: string } | undefined;
  if (!row) return null;
  if (!/^[a-f0-9]{64}\\.json$/.test(row.file_name)) fail('COMPONENT_CAD_PATH_INVALID', '组件 CAD 文件名无效。', 409);
  const directory = geometryDirectory(studio, assemblySha);
  safeDirectory(directory);
  const path = join(directory, row.file_name);
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 512 * 1024 * 1024) fail('COMPONENT_CAD_PATH_INVALID', '组件 CAD 工件不是受信任的普通文件或超过大小限制。', 409);
  const record = JSON.parse(readFileSync(path, 'utf-8')) as ComponentGeometry;
  const { artifact_sha256: artifact, ...base } = record;
  if (artifact !== row.artifact_sha256 || record.assembly_sha256 !== assemblySha || digest(base) !== artifact) {
    fail('COMPONENT_CAD_CORRUPT', '已保存的组件 CAD 工件摘要不匹配；未显示替代模型。', 409);
  }
  return record;
}
function saveGeometry(studio: Studio, record: ComponentGeometry): ComponentGeometry {
  const directory = geometryDirectory(studio, record.assembly_sha256);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  safeDirectory(directory);
  const fileName = `${record.artifact_sha256}.json`;
  const target = join(directory, fileName);
  if (!existsSync(target)) {
    const stage = join(directory, `.${fileName}.${randomBytes(8).toString('hex')}.part`);
    writeFileSync(stage, JSON.stringify(record), { flag: 'wx', mode: 0o600 });
    try { linkSync(stage, target); }
    catch (error) { if (!existsSync(target)) throw error; }
    finally { if (existsSync(stage)) unlinkSync(stage); }
  }
  studio.library.db.prepare('INSERT OR IGNORE INTO component_geometry (artifact_sha256, assembly_sha256, manifest_sha256, file_name, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(record.artifact_sha256, record.assembly_sha256, record.method.manifest_sha256, fileName, new Date().toISOString());
  return record;
}
async function buildGeometry(studio: Studio, assembly: ComponentAssembly, entry: LibraryEntry): Promise<ComponentGeometry> {
  const definitions = new Map(listDefinitions(studio).map(item => [`${item.component_id}@${item.version}`, item]));
  const unsupported = assembly.instances.map(instance => ({ instance, definition: definitions.get(`${instance.component_id}@${instance.component_version}`) }))
    .filter(({ instance, definition }) => !definition || definition.geometry_capability === 'not_implemented'
      || (instance.semantic_role === 'conductor' && !['solid_round', 'stranded_round', 'sectoral'].includes(String(instance.manufacturing.form)))
      || (instance.manufacturing.form === 'tape' && (instance.manufacturing.tape_application !== 'single_gap' && instance.manufacturing.tape_application !== 'two_tape_gap'
        || Number(instance.manufacturing.overlap ?? 0) > 0)));
  if (unsupported.length) {
    const names = unsupported.map(item => item.definition?.name ?? item.instance.component_id).join('、');
    fail('COMPONENT_GEOMETRY_UNSUPPORTED', `以下组件已登记但尚无真实 CAD 几何实现：${names}。未生成替代实体。`);
  }
  const materialized = applyAssembly(entry, assembly);
  const built = await studio.core.call<any>('product.geometry', { entry: materialized });
  const sourceLayers = built?.model?.layers;
  if (!Array.isArray(sourceLayers) || sourceLayers.length !== assembly.instances.length) {
    fail('COMPONENT_GEOMETRY_MAPPING_FAILED', 'CAD 实体层数与已锁定组件实例不一致，未发布模型。', 409);
  }
  const used = new Set<string>();
  const layers = sourceLayers.map((layer: Raw) => {
    const target = asRecord(layer.source_target);
    const match = assembly.instances.find(instance => !used.has(instance.instance_id)
      && instance.semantic_role === layer.role
      && (target.scope === 'core'
        ? instance.target === 'core' && instance.core_id === target.core_id
        : target.scope === 'common' && instance.target === 'common'));
    if (!match) fail('COMPONENT_GEOMETRY_MAPPING_FAILED', `CAD 层 ${String(layer.role)} 无法映射到稳定组件实例 UID。`, 409);
    used.add(match.instance_id);
    return { ...layer, component_uid: match.instance_id, component_instance_id: match.instance_id,
      component_id: match.component_id, component_version: match.component_version, definition_digest: match.definition_digest };
  });
  if (used.size !== assembly.instances.length) fail('COMPONENT_GEOMETRY_MAPPING_FAILED', '有组件实例没有对应的 BRep 实体层，未发布模型。', 409);
  const componentRegions = layers.map((layer: Raw) => ({
    uid: String(layer.component_uid), entity_uid: String(layer.entity), component_instance_id: String(layer.component_instance_id),
    component_id: String(layer.component_id), component_version: String(layer.component_version),
    definition_digest: String(layer.definition_digest), role: String(layer.role), material_ref: String(layer.material),
  }));
  const recordBase = {
    schema: 'cablesim.component-cad/1' as const,
    spec: entry.id, version: Number(entry.version), content_sha256: entry.content_sha256,
    assembly_id: assembly.assembly_id, assembly_sha256: assembly.assembly_sha256,
    method: built.method, warnings: built.warnings ?? [], environment: built.environment ?? {},
    model: { ...built.model, layers, component_regions: componentRegions, assembly_sha256: assembly.assembly_sha256 },
  };
  const record = { ...recordBase, artifact_sha256: digest(recordBase) } as ComponentGeometry;
  return saveGeometry(studio, record);
}

export function componentOperations(studio: Studio): Operation[] {
  ensureTables(studio);
  return [
    { id: 'components.catalog', title: '组件定义库', description: '读取已注册的、版本不可覆盖的电缆组件定义。定义只提供语义与能力声明，不会伪造尺寸或制造参数。',
      kind: 'read', parameters: obj({}), execute: async (): Promise<ComponentCatalog> => ({ roles: ROLE_TEMPLATES, definitions: listDefinitions(studio) }) },
    { id: 'components.assembly.get', title: '读取组件装配快照', description: '读取绑定到精确型号版本的不可变组件装配与来源摘要。',
      kind: 'read', parameters: exact, execute: async (params: { spec: string; version: number }) => readAssembly(studio, params.spec, params.version) },
    { id: 'components.assembly.import', title: '从型号版本建立组件快照', description: '把已保存型号中的导体、绝缘、屏蔽、护套、填充和铠装映射为版本锁定组件实例；来源与原型号内容摘要一并保存，不修改原型号。',
      kind: 'write', human_only: true, parameters: selected,
      review: async (params: { spec: string; version?: number }) => ({ title: `从 ${params.spec} 建立组件装配快照`, changes: [], ...(params.version ? { version: params.version } : {}) }),
      execute: async (params: { spec: string; version?: number }, context: Context) => importAssembly(studio, params, context) },
    { id: 'components.assembly.update', title: '修改组件尺寸、材料与制造参数', description: '基于当前组件快照创建新的不可变装配修订。只允许修改白名单 SI 尺寸、材料引用和制造参数，不改写原型号版本或既有装配。',
      kind: 'write', human_only: true, parameters: assemblyUpdateInput,
      review: async (params: { spec: string; version: number }) => ({ title: '修改 ' + params.spec + ' 第 ' + params.version + ' 版的组件装配', changes: [], version: params.version }),
      execute: async (params: Parameters<typeof updateAssembly>[1], context: Context) => updateAssembly(studio, params, context) },
    { id: 'components.assembly.publish', title: '发布组件修订为型号新版本', description: '仅把可映射到原结构表字段的尺寸/制造参数提交给既有型号修订流程；重新校验后生成新草稿型号版本，并为新版本建立组件快照。材料变更或结构表不能表达的参数会明确拒绝。',
      kind: 'write', human_only: true, parameters: publishInput,
      review: async (params: { spec: string; version: number }) => ({ title: '将组件装配修订发布为 ' + params.spec + ' 的新型号版本', changes: [], version: params.version }),
      execute: async (params: { spec: string; version: number; expected_assembly_sha256: string; note: string }, context: Context) => publishAssembly(studio, params, context) },
    { id: 'components.geometry', title: '生成组件关联 CAD', description: '对已保存组件快照调用现有 CadQuery/OpenCASCADE 几何插件，将每个 BRep 实体层绑定到稳定 component UID，并保存不可变 STEP/CAD 工件。未实现的结构明确拒绝。',
      kind: 'run', human_only: true, parameters: geometryInput,
      execute: async (params: { spec: string; version: number; force?: boolean }) => {
        const assembly = readAssembly(studio, params.spec, params.version);
        if (!assembly) fail('COMPONENT_ASSEMBLY_NOT_FOUND', '请先为此型号版本建立组件快照。', 404);
        const entry = studio.library.entry(params.spec, params.version);
        if (entry.content_sha256 !== assembly.source_content_sha256) fail('COMPONENT_SOURCE_MOVED', '型号内容摘要与组件快照不一致；拒绝用其他版本替代。', 409);
        if (!params.force) {
          const saved = readGeometry(studio, assembly.assembly_sha256);
          if (saved) return saved;
        }
        return buildGeometry(studio, assembly, entry);
      } },
    { id: 'components.geometry.get', title: '读取已保存组件 CAD', description: '只读取与组件装配摘要绑定且通过 SHA-256 校验的 CAD/STEP 工件。',
      kind: 'read', parameters: exact, execute: async (params: { spec: string; version: number }) => {
        const assembly = readAssembly(studio, params.spec, params.version);
        return assembly ? readGeometry(studio, assembly.assembly_sha256) : null;
      } },
  ];
}
 }),
  version: str({ pattern: '^[0-9]+\\.[0-9]+\\.[0-9]+

function fail(code: string, message: string, status = 422): never {
  throw new StudioError({ code, message }, status);
}
function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90) || 'component';
}
function asRecord(value: unknown): Raw {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Raw : {};
}
function scalarProperties(source: Raw, excluded: Set<string>): Record<string, string | number | boolean> {
  const result: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(source)) {
    if (excluded.has(key) || value === null || value === undefined) continue;
    if (typeof value === 'string' || typeof value === 'boolean') result[key] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) result[key] = value;
  }
  return result;
}
function dimensions(source: Raw, keys: string[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 10) result[key] = value;
  }
  return result;
}
function familyFor(role: string): ComponentDefinition['family'] {
  if (role === 'conductor') return 'electrical';
  if (['metallic_screen', 'metallic_sheath', 'armour'].includes(role)) return 'metallic';
  if (role === 'filler') return 'filling';
  if (role === 'water_blocking') return 'barrier';
  if (['binder', 'tape'].includes(role)) return 'mechanical';
  return 'polymer';
}
function capabilityFor(role: string, form: string, raw: Raw): GeometryCapability {
  if (role === 'conductor') {
    if (form === 'stranded_round') return 'helical_wire';
    if (form === 'sectoral') return 'explicit_profile';
    if (form === 'solid_round') return 'solid_round';
    return 'not_implemented';
  }
  if (form === 'corrugated') return 'not_implemented';
  if (form === 'wires') return 'helical_wire';
  if (form === 'tape') {
    if (raw.tape_application === 'two_tape_gap' && role === 'armour') return 'two_tape';
    if (raw.tape_application === 'single_gap' && raw.overlap == null && role !== 'armour') return 'helical_tape';
    return 'not_implemented';
  }
  if (role === 'armour' || role === 'binder' || (role === 'metallic_sheath' && form !== 'smooth')) return 'not_implemented';
  if (role === 'metallic_screen' && form !== 'smooth') return 'not_implemented';
  if (role === 'filler') return 'profile_offset';
  if (form === 'smooth' || form === 'unspecified') return 'concentric_layer';
  return 'not_implemented';
}
function makeDefinition(role: string, form: string, material: string, raw: Raw): ComponentDefinition {
  const capability = capabilityFor(role, form, raw);
  const notes = capability === 'not_implemented'
    ? ['已登记语义组件；当前 CAD 内核不支持此几何，生成时将明确拒绝，不会生成替代实体。']
    : form === 'stranded_round_compacted'
      ? ['当前 CAD 按设计外径包络表示，不代表真实压实单丝接触形态。']
      : form === 'segmental'
        ? ['当前 CAD 按设计外径包络表示，未建分割缝。']
        : form === 'unspecified' && role === 'conductor'
          ? ['仅表示已声明外径包络；单丝构造未指定，不代表真实绞线实体。'] : [];
  const definition: ComponentDefinition = {
    schema_version: 'cablesim.component-definition/1',
    component_id: 'component/' + slug(role + '-' + form + '-' + (typeof raw.tape_application === 'string' ? raw.tape_application : '') + '-' + material),
    version: '1.0.0', name: `${ROLE_LABELS[role] ?? role} · ${form}`.slice(0, 120),
    family: familyFor(role), semantic_role: role as ComponentRole, geometry_capability: capability,
    material_ref: material, dimensions_m: {}, manufacturing: {}, source: SOURCE,
    verification: 'unverified', notes,
  };
  return definition;
}
function buildAssembly(entry: LibraryEntry, revision: number, actor: string): { assembly: ComponentAssembly; definitions: DefinitionMap } {
  const cable = entry.payload.cable_type as unknown as Raw & { id: string; construction: ComponentAssembly['construction']; cores: Raw[]; common_layers: Raw[] };
  const materials = new Set(entry.payload.materials.map(item => item.id));
  const definitions: DefinitionMap = new Map();
  const instances: ComponentInstance[] = [];
  const add = (rawValue: unknown, role: string, target: 'core' | 'common', coreId: string | null) => {
    const raw = asRecord(rawValue);
    const material = raw.material;
    if (typeof material !== 'string' || !materials.has(material)) fail('COMPONENT_MATERIAL_MISSING', `${role} 的材料引用缺失或不属于此型号版本。`);
    const form = typeof raw.form === 'string' ? raw.form : 'unspecified';
    const definition = makeDefinition(role, form, material, raw);
    const key = `${definition.component_id}@${definition.version}`;
    definitions.set(key, definition);
    const keys = role === 'conductor'
      ? ['diameter', 'nominal_area', 'wire_diameter', 'lay_length', 'mean_wire_diameter']
      : ['thickness', 'corrugation_depth', 'corrugation_pitch', 'wire_diameter', 'lay_length', 'tape_width',
          'nominal_tape_thickness', 'minimum_thickness', 'maximum_thickness', 'mean_thickness', 'mean_wire_diameter',
          'screen_inner_diameter', 'minimum_tape_thickness', 'reverse_binder_width'];
    const dims = dimensions(raw, keys);
    const manufacturing = scalarProperties(raw, new Set(['role', 'material', ...keys]));
    const instance: ComponentInstance = {
      schema_version: 'cablesim.component-instance/1',
      instance_id: `component-instance/${slug(`${entry.id}-v${entry.version}-${target}-${coreId ?? 'common'}-${role}`)}`,
      component_id: definition.component_id, component_version: definition.version,
      semantic_role: role as ComponentRole, target, core_id: coreId,
      material_ref: material, dimensions_m: dims, manufacturing, source: SOURCE,
      definition_digest: digest(definition),
    };
    instances.push(instance);
  };
  if (!Array.isArray(cable.cores) || cable.cores.length < 1 || cable.cores.length > 16) fail('COMPONENT_CORE_COUNT', '组件装配仅接受 1–16 个明确定位的线芯。');
  for (const coreValue of cable.cores) {
    const core = asRecord(coreValue);
    const coreId = typeof core.id === 'string' ? core.id : '';
    if (!coreId) fail('COMPONENT_CORE_ID', '组件装配缺少稳定线芯 ID。');
    add(core.conductor, 'conductor', 'core', coreId);
    const layers = Array.isArray(core.layers) ? core.layers : [];
    for (const layer of layers) add(layer, String(asRecord(layer).role ?? ''), 'core', coreId);
  }
  for (const layer of cable.common_layers ?? []) add(layer, String(asRecord(layer).role ?? ''), 'common', null);
  const corePositions = cable.cores.map(value => {
    const core = asRecord(value);
    return { core_id: String(core.id), x_m: typeof core.x === 'number' ? core.x : 0, z_m: typeof core.z === 'number' ? core.z : 0 };
  });
  const createdAt = new Date().toISOString();
  const base = {
    schema_version: 'cablesim.component-assembly/1' as const,
    assembly_id: `assembly/${slug(entry.id)}-v${Number(entry.version)}-r${revision}`,
    spec_id: entry.id, spec_version: Number(entry.version), revision,
    source_content_sha256: entry.content_sha256,
    source_reference: (entry.source || '来源未提供').slice(0, 4000),
    construction: cable.construction, core_positions: corePositions, instances,
    created_at: createdAt, created_by: actor.slice(0, 120),
  };
  return { assembly: { ...base, assembly_sha256: digest(base) }, definitions };
}
function ensureTables(studio: Studio): void { studio.library.db.exec(TABLES); }
function listDefinitions(studio: Studio): ComponentDefinition[] {
  const rows = studio.library.db.prepare('SELECT body FROM component_definition ORDER BY component_id, version').all() as { body: string }[];
  return rows.map(row => JSON.parse(row.body) as ComponentDefinition);
}
function readAssembly(studio: Studio, spec: string, version: number): ComponentAssembly | null {
  const row = studio.library.db.prepare(
    'SELECT body FROM component_assembly WHERE spec_id = ? AND spec_version = ? ORDER BY revision DESC LIMIT 1',
  ).get(spec, version) as { body: string } | undefined;
  return row ? JSON.parse(row.body) as ComponentAssembly : null;
}
function importAssembly(studio: Studio, params: { spec: string; version?: number }, context: Context): ComponentAssembly {
  const entry = studio.library.entry(params.spec, params.version === undefined ? undefined : params.version);
  const version = Number(entry.version);
  const db = studio.library.db;
  const tx = db.transaction(() => {
    const old = db.prepare('SELECT body, source_content_sha256 FROM component_assembly WHERE spec_id = ? AND spec_version = ? ORDER BY revision DESC LIMIT 1')
      .get(entry.id, version) as { body: string; source_content_sha256: string } | undefined;
    if (old) {
      if (old.source_content_sha256 !== entry.content_sha256) fail('COMPONENT_SOURCE_MOVED', '组件装配已绑定其他型号内容摘要；不能覆盖原快照。', 409);
      return JSON.parse(old.body) as ComponentAssembly;
    }
    const next = db.prepare('SELECT COALESCE(MAX(revision), 0) + 1 AS revision FROM component_assembly WHERE spec_id = ? AND spec_version = ?')
      .get(entry.id, version) as { revision: number };
    const { assembly, definitions } = buildAssembly(entry, next.revision, context.by === 'agent' ? 'Agent' : studio.user);
    for (const definition of definitions.values()) {
      const definitionSha = digest(definition);
      const existing = db.prepare('SELECT definition_sha256 FROM component_definition WHERE component_id = ? AND version = ?')
        .get(definition.component_id, definition.version) as { definition_sha256: string } | undefined;
      if (existing && existing.definition_sha256 !== definitionSha) fail('COMPONENT_VERSION_CONFLICT', `组件版本不可覆盖：${definition.component_id}@${definition.version}`, 409);
      if (!existing) db.prepare('INSERT INTO component_definition (component_id, version, definition_sha256, body, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)')
        .run(definition.component_id, definition.version, definitionSha, JSON.stringify(definition), assembly.created_at, assembly.created_by);
    }
    db.prepare('INSERT INTO component_assembly (assembly_id, spec_id, spec_version, revision, source_content_sha256, assembly_sha256, body, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(assembly.assembly_id, assembly.spec_id, assembly.spec_version, assembly.revision, assembly.source_content_sha256,
        assembly.assembly_sha256, JSON.stringify(assembly), assembly.created_at, assembly.created_by);
    return assembly;
  });
  return tx();
}

const EDITABLE_DIMENSIONS = new Set(DIMENSION_KEYS);
const EDITABLE_MANUFACTURING = new Set([
  'wire_count', 'lay_direction', 'tape_count', 'overlap', 'lay_factor', 'tape_gap',
  'reverse_binder_count', 'insulated_wires', 'minimum_overlap',
]);

function componentTarget(entry: LibraryEntry, instance: ComponentInstance): Raw {
  const cable = entry.payload.cable_type as unknown as Raw & { cores: Raw[]; common_layers: Raw[] };
  const core = instance.target === 'core' ? cable.cores.find(item => item.id === instance.core_id) : null;
  const target = instance.semantic_role === 'conductor'
    ? asRecord(core?.conductor)
    : instance.target === 'core'
      ? asRecord((Array.isArray(core?.layers) ? core.layers : []).find(layer => asRecord(layer).role === instance.semantic_role))
      : asRecord((Array.isArray(cable.common_layers) ? cable.common_layers : []).find(layer => asRecord(layer).role === instance.semantic_role));
  if (!Object.keys(target).length) fail('COMPONENT_INSTANCE_MAPPING_FAILED', '组件实例无法映射回型号结构：' + instance.instance_id, 409);
  return target;
}

function updateAssembly(studio: Studio, params: {
  spec: string; version: number; expected_assembly_sha256: string;
  updates: { instance_id: string; material_ref?: string; dimensions_m?: Record<string, number>; manufacturing?: Record<string, string | number | boolean> }[];
}, context: Context): ComponentAssembly {
  const current = readAssembly(studio, params.spec, params.version);
  if (!current) fail('COMPONENT_ASSEMBLY_NOT_FOUND', '此型号版本尚无组件快照。', 404);
  if (current.assembly_sha256 !== params.expected_assembly_sha256) fail('COMPONENT_ASSEMBLY_MOVED', '组件装配已被其他操作更新；请重新读取后再编辑。', 409);
  const entry = studio.library.entry(params.spec, params.version);
  if (entry.content_sha256 !== current.source_content_sha256) fail('COMPONENT_SOURCE_MOVED', '型号内容摘要与组件快照不一致；拒绝修改。', 409);
  const seen = new Set<string>();
  const byId = new Map(current.instances.map(instance => [instance.instance_id, instance]));
  for (const update of params.updates) {
    if (seen.has(update.instance_id)) fail('COMPONENT_UPDATE_DUPLICATE', '同一组件实例不能在一次提交中重复修改。');
    seen.add(update.instance_id);
    const instance = byId.get(update.instance_id);
    if (!instance) fail('COMPONENT_INSTANCE_UNKNOWN', '组件实例不存在：' + update.instance_id, 404);
    if (update.material_ref && !entry.payload.materials.some(material => material.id === update.material_ref)) {
      fail('COMPONENT_MATERIAL_MISSING', '新材料引用不属于当前型号版本：' + update.material_ref);
    }
    for (const [key, value] of Object.entries(update.dimensions_m ?? {})) {
      if (!EDITABLE_DIMENSIONS.has(key) || !Number.isFinite(value) || value <= 0 || value >= 10) {
        fail('COMPONENT_DIMENSION_INVALID', '尺寸 ' + key + ' 必须是已支持的正 SI 尺寸。');
      }
    }
    for (const [key, value] of Object.entries(update.manufacturing ?? {})) {
      if (!EDITABLE_MANUFACTURING.has(key)) fail('COMPONENT_MANUFACTURING_LOCKED', '制造字段 ' + key + ' 属于组件类型或几何能力，不能在此处修改。');
      if (typeof value === 'number' && !Number.isFinite(value)) fail('COMPONENT_MANUFACTURING_INVALID', '制造参数 ' + key + ' 必须是有限数值。');
      if (key === 'wire_count' || key === 'tape_count' || key === 'reverse_binder_count') {
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) fail('COMPONENT_MANUFACTURING_INVALID', key + ' 必须为正整数。');
      }
      if (key === 'lay_direction' && value !== 'left' && value !== 'right') fail('COMPONENT_MANUFACTURING_INVALID', 'lay_direction 仅允许 left/right。');
      if (key === 'overlap' && (typeof value !== 'number' || value < 0 || value >= 1)) fail('COMPONENT_MANUFACTURING_INVALID', 'overlap 必须在 [0,1) 范围内。');
      if (key === 'lay_factor' && (typeof value !== 'number' || value < 1)) fail('COMPONENT_MANUFACTURING_INVALID', 'lay_factor 不得小于 1。');
      if (key === 'insulated_wires' && typeof value !== 'boolean') fail('COMPONENT_MANUFACTURING_INVALID', 'insulated_wires 必须为布尔值。');
    }
    const materialChanged = Boolean(update.material_ref && update.material_ref !== instance.material_ref);
    const dimensionsChanged = Object.entries(update.dimensions_m ?? {}).some(([key, value]) => instance.dimensions_m[key] !== value);
    const manufacturingChanged = Object.entries(update.manufacturing ?? {}).some(([key, value]) => instance.manufacturing[key] !== value);
    if (!materialChanged && !dimensionsChanged && !manufacturingChanged) {
      fail('COMPONENT_UPDATE_EMPTY', '组件修改没有产生材料、尺寸或制造参数变化。');
    }
  }
  const newDefinitions = new Map<string, ComponentDefinition>();
  const instances = current.instances.map(instance => {
    const update = params.updates.find(item => item.instance_id === instance.instance_id);
    if (!update) return instance;
    let next: ComponentInstance = {
      ...instance,
      dimensions_m: { ...instance.dimensions_m, ...(update.dimensions_m ?? {}) },
      manufacturing: { ...instance.manufacturing, ...(update.manufacturing ?? {}) },
    };
    if (update.material_ref && update.material_ref !== instance.material_ref) {
      const definition = makeDefinition(instance.semantic_role, String(next.manufacturing.form ?? 'unspecified'), update.material_ref, next.manufacturing);
      newDefinitions.set(definition.component_id + '@' + definition.version, definition);
      next = { ...next, component_id: definition.component_id, component_version: definition.version,
        material_ref: update.material_ref, definition_digest: digest(definition) };
    }
    return next;
  });
  const createdAt = new Date().toISOString();
  const revision = current.revision + 1;
  const base = {
    ...current, assembly_id: 'assembly/' + slug(params.spec) + '-v' + params.version + '-r' + revision,
    revision, instances, created_at: createdAt, created_by: context.by === 'agent' ? 'Agent' : studio.user,
  };
  const assembly: ComponentAssembly = { ...base, assembly_sha256: digest(base) };
  const db = studio.library.db;
  db.transaction(() => {
    for (const definition of newDefinitions.values()) {
      const definitionSha = digest(definition);
      const existing = db.prepare('SELECT definition_sha256 FROM component_definition WHERE component_id = ? AND version = ?')
        .get(definition.component_id, definition.version) as { definition_sha256: string } | undefined;
      if (existing && existing.definition_sha256 !== definitionSha) fail('COMPONENT_VERSION_CONFLICT', '组件定义版本不可覆盖：' + definition.component_id + '@' + definition.version, 409);
      if (!existing) db.prepare('INSERT INTO component_definition (component_id, version, definition_sha256, body, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)')
        .run(definition.component_id, definition.version, definitionSha, JSON.stringify(definition), assembly.created_at, assembly.created_by);
    }
    db.prepare('INSERT INTO component_assembly (assembly_id, spec_id, spec_version, revision, source_content_sha256, assembly_sha256, body, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(assembly.assembly_id, assembly.spec_id, assembly.spec_version, assembly.revision, assembly.source_content_sha256,
        assembly.assembly_sha256, JSON.stringify(assembly), assembly.created_at, assembly.created_by);
  })();
  return assembly;
}

function applyAssembly(entry: LibraryEntry, assembly: ComponentAssembly): LibraryEntry {
  const copy = JSON.parse(JSON.stringify(entry)) as LibraryEntry;
  for (const instance of assembly.instances) {
    const target = componentTarget(copy, instance);
    if (!copy.payload.materials.some(material => material.id === instance.material_ref)) fail('COMPONENT_MATERIAL_MISSING', '组件引用的材料不属于当前型号版本：' + instance.material_ref);
    Object.assign(target, instance.dimensions_m, instance.manufacturing, { material: instance.material_ref });
  }
  return copy;
}

function structureValuesFromAssembly(entry: LibraryEntry, assembly: ComponentAssembly): Record<string, number> {
  const values: Record<string, number> = {};
  const put = (field: string, value: number, scale: number) => {
    const tableValue = value * scale;
    if (!Number.isFinite(tableValue) || tableValue <= 0) fail('COMPONENT_PUBLISH_VALUE_INVALID', '组件参数无法转换为有效结构表数值：' + field);
    if (field in values && Math.abs(values[field] - tableValue) > 1e-9) {
      fail('COMPONENT_PUBLISH_NONUNIFORM', '多个线芯的 ' + field + ' 不一致；当前型号结构表无法表达逐芯差异。');
    }
    values[field] = tableValue;
  };
  for (const instance of assembly.instances) {
    const original = componentTarget(entry, instance);
    if (instance.material_ref !== original.material) fail('COMPONENT_PUBLISH_MATERIAL_UNSUPPORTED', '产品型号修订接口尚不能更换材料；材料变更保留在组件装配草稿中，未发布为型号版本。');
    const dimensionField = (key: string): { field: string; scale: number } | null => {
      if (instance.semantic_role === 'conductor') {
        const fields: Record<string, { field: string; scale: number }> = {
          diameter: { field: 'conductor_diameter', scale: 1000 },
          nominal_area: { field: 'area', scale: 1e6 },
          wire_diameter: { field: 'conductor_wire_diameter', scale: 1000 },
        };
        return fields[key] ?? null;
      }
      if (instance.semantic_role === 'conductor_screen' && key === 'thickness') return { field: 'conductor_screen_thickness', scale: 1000 };
      if (instance.semantic_role === 'insulation' && key === 'thickness') return { field: 'insulation_thickness', scale: 1000 };
      if (instance.semantic_role === 'insulation_screen' && key === 'thickness') return { field: 'insulation_screen_thickness', scale: 1000 };
      if (instance.semantic_role === 'metallic_screen') {
        if (key === 'nominal_tape_thickness' || key === 'thickness') return { field: 'screen_tape_thickness', scale: 1000 };
        if (key === 'tape_width') return { field: 'screen_tape_width', scale: 1000 };
      }
      if (instance.semantic_role === 'binder' && key === 'thickness') return { field: 'binder_thickness', scale: 1000 };
      if (instance.semantic_role === 'bedding' && key === 'thickness') return { field: 'bedding_thickness', scale: 1000 };
      if (instance.semantic_role === 'oversheath' && key === 'thickness') return { field: 'oversheath_thickness', scale: 1000 };
      if (instance.semantic_role === 'armour') {
        if (instance.manufacturing.form === 'tape') {
          if (key === 'nominal_tape_thickness' || key === 'thickness') return { field: 'armour_tape_thickness', scale: 1000 };
          if (key === 'tape_width') return { field: 'armour_tape_width', scale: 1000 };
        }
        if (key === 'wire_diameter') return { field: 'armour_wire_diameter', scale: 1000 };
      }
      return null;
    };
    for (const [key, value] of Object.entries(instance.dimensions_m)) {
      if (original[key] === value) continue;
      const mapping = dimensionField(key);
      if (!mapping) fail('COMPONENT_PUBLISH_FIELD_UNSUPPORTED', '型号结构表不能表达组件字段 ' + instance.semantic_role + '.' + key + '；修订仍保留在组件装配中。');
      if (mapping.field === 'area') fail('COMPONENT_PUBLISH_IDENTITY_LOCKED', '标称截面属于型号身份，不能通过组件装配修改；请另建规格。');
      put(mapping.field, value, mapping.scale);
    }
    for (const [key, value] of Object.entries(instance.manufacturing)) {
      if (original[key] === value) continue;
      if (instance.semantic_role === 'conductor' && key === 'wire_count') put('conductor_wire_count', Number(value), 1);
      else if (instance.semantic_role === 'conductor' && key === 'r20') put('r20', Number(value), 1000);
      else if (instance.semantic_role === 'metallic_screen' && key === 'overlap') put('screen_tape_overlap', Number(value), 100);
      else if (instance.semantic_role === 'armour' && key === 'wire_count') put('armour_wire_count', Number(value), 1);
      else fail('COMPONENT_PUBLISH_FIELD_UNSUPPORTED', '型号结构表不能表达制造参数 ' + instance.semantic_role + '.' + key + '；修订仍保留在组件装配中。');
    }
  }
  if (!Object.keys(values).length) fail('COMPONENT_PUBLISH_UNCHANGED', '当前组件修订没有可发布到型号结构表的变化。');
  return values;
}

async function publishAssembly(studio: Studio, params: { spec: string; version: number; expected_assembly_sha256: string; note: string }, context: Context) {
  const assembly = readAssembly(studio, params.spec, params.version);
  if (!assembly) fail('COMPONENT_ASSEMBLY_NOT_FOUND', '此型号版本尚无组件快照。', 404);
  if (assembly.assembly_sha256 !== params.expected_assembly_sha256) fail('COMPONENT_ASSEMBLY_MOVED', '组件装配已更新；请重新读取后发布。', 409);
  const entry = studio.library.entry(params.spec, params.version);
  if (entry.content_sha256 !== assembly.source_content_sha256) fail('COMPONENT_SOURCE_MOVED', '型号内容摘要与组件快照不一致；拒绝发布。', 409);
  if (!params.note.trim()) fail('COMPONENT_PUBLISH_NOTE_REQUIRED', '请填写本次型号修订原因。');
  const revision = studio.operations.get('library.revise');
  if (!revision) fail('COMPONENT_PUBLISH_UNAVAILABLE', '型号版本修订操作不可用。', 503);
  const values = structureValuesFromAssembly(entry, assembly);
  const result = await revision.execute({ spec: params.spec, version: params.version, values, note: params.note.trim() }, context) as { version: { number: number } };
  const nextAssembly = importAssembly(studio, { spec: params.spec, version: result.version.number }, context);
  return { spec: params.spec, previous_version: params.version, version: result.version.number, assembly: nextAssembly };
}
function geometryDirectory(studio: Studio, assemblySha: string): string {
  return join(studio.home, 'component-cad', assemblySha);
}
function safeDirectory(path: string): void {
  const info = lstatSync(path);
  if (!info.isDirectory() || info.isSymbolicLink()) fail('COMPONENT_CAD_PATH_INVALID', '组件 CAD 缓存目录不是受信任的普通目录。', 409);
}
function readGeometry(studio: Studio, assemblySha: string): ComponentGeometry | null {
  const row = studio.library.db.prepare(
    'SELECT artifact_sha256, file_name FROM component_geometry WHERE assembly_sha256 = ? ORDER BY created_at DESC, artifact_sha256 DESC LIMIT 1',
  ).get(assemblySha) as { artifact_sha256: string; file_name: string } | undefined;
  if (!row) return null;
  if (!/^[a-f0-9]{64}\\.json$/.test(row.file_name)) fail('COMPONENT_CAD_PATH_INVALID', '组件 CAD 文件名无效。', 409);
  const directory = geometryDirectory(studio, assemblySha);
  safeDirectory(directory);
  const path = join(directory, row.file_name);
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 512 * 1024 * 1024) fail('COMPONENT_CAD_PATH_INVALID', '组件 CAD 工件不是受信任的普通文件或超过大小限制。', 409);
  const record = JSON.parse(readFileSync(path, 'utf-8')) as ComponentGeometry;
  const { artifact_sha256: artifact, ...base } = record;
  if (artifact !== row.artifact_sha256 || record.assembly_sha256 !== assemblySha || digest(base) !== artifact) {
    fail('COMPONENT_CAD_CORRUPT', '已保存的组件 CAD 工件摘要不匹配；未显示替代模型。', 409);
  }
  return record;
}
function saveGeometry(studio: Studio, record: ComponentGeometry): ComponentGeometry {
  const directory = geometryDirectory(studio, record.assembly_sha256);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  safeDirectory(directory);
  const fileName = `${record.artifact_sha256}.json`;
  const target = join(directory, fileName);
  if (!existsSync(target)) {
    const stage = join(directory, `.${fileName}.${randomBytes(8).toString('hex')}.part`);
    writeFileSync(stage, JSON.stringify(record), { flag: 'wx', mode: 0o600 });
    try { linkSync(stage, target); }
    catch (error) { if (!existsSync(target)) throw error; }
    finally { if (existsSync(stage)) unlinkSync(stage); }
  }
  studio.library.db.prepare('INSERT OR IGNORE INTO component_geometry (artifact_sha256, assembly_sha256, manifest_sha256, file_name, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(record.artifact_sha256, record.assembly_sha256, record.method.manifest_sha256, fileName, new Date().toISOString());
  return record;
}
async function buildGeometry(studio: Studio, assembly: ComponentAssembly, entry: LibraryEntry): Promise<ComponentGeometry> {
  const definitions = new Map(listDefinitions(studio).map(item => [`${item.component_id}@${item.version}`, item]));
  const unsupported = assembly.instances.map(instance => ({ instance, definition: definitions.get(`${instance.component_id}@${instance.component_version}`) }))
    .filter(({ instance, definition }) => !definition || definition.geometry_capability === 'not_implemented'
      || (instance.semantic_role === 'conductor' && !['solid_round', 'stranded_round', 'sectoral'].includes(String(instance.manufacturing.form)))
      || (instance.manufacturing.form === 'tape' && (instance.manufacturing.tape_application !== 'single_gap' && instance.manufacturing.tape_application !== 'two_tape_gap'
        || Number(instance.manufacturing.overlap ?? 0) > 0)));
  if (unsupported.length) {
    const names = unsupported.map(item => item.definition?.name ?? item.instance.component_id).join('、');
    fail('COMPONENT_GEOMETRY_UNSUPPORTED', `以下组件已登记但尚无真实 CAD 几何实现：${names}。未生成替代实体。`);
  }
  const materialized = applyAssembly(entry, assembly);
  const built = await studio.core.call<any>('product.geometry', { entry: materialized });
  const sourceLayers = built?.model?.layers;
  if (!Array.isArray(sourceLayers) || sourceLayers.length !== assembly.instances.length) {
    fail('COMPONENT_GEOMETRY_MAPPING_FAILED', 'CAD 实体层数与已锁定组件实例不一致，未发布模型。', 409);
  }
  const used = new Set<string>();
  const layers = sourceLayers.map((layer: Raw) => {
    const target = asRecord(layer.source_target);
    const match = assembly.instances.find(instance => !used.has(instance.instance_id)
      && instance.semantic_role === layer.role
      && (target.scope === 'core'
        ? instance.target === 'core' && instance.core_id === target.core_id
        : target.scope === 'common' && instance.target === 'common'));
    if (!match) fail('COMPONENT_GEOMETRY_MAPPING_FAILED', `CAD 层 ${String(layer.role)} 无法映射到稳定组件实例 UID。`, 409);
    used.add(match.instance_id);
    return { ...layer, component_uid: match.instance_id, component_instance_id: match.instance_id,
      component_id: match.component_id, component_version: match.component_version, definition_digest: match.definition_digest };
  });
  if (used.size !== assembly.instances.length) fail('COMPONENT_GEOMETRY_MAPPING_FAILED', '有组件实例没有对应的 BRep 实体层，未发布模型。', 409);
  const componentRegions = layers.map((layer: Raw) => ({
    uid: String(layer.component_uid), entity_uid: String(layer.entity), component_instance_id: String(layer.component_instance_id),
    component_id: String(layer.component_id), component_version: String(layer.component_version),
    definition_digest: String(layer.definition_digest), role: String(layer.role), material_ref: String(layer.material),
  }));
  const recordBase = {
    schema: 'cablesim.component-cad/1' as const,
    spec: entry.id, version: Number(entry.version), content_sha256: entry.content_sha256,
    assembly_id: assembly.assembly_id, assembly_sha256: assembly.assembly_sha256,
    method: built.method, warnings: built.warnings ?? [], environment: built.environment ?? {},
    model: { ...built.model, layers, component_regions: componentRegions, assembly_sha256: assembly.assembly_sha256 },
  };
  const record = { ...recordBase, artifact_sha256: digest(recordBase) } as ComponentGeometry;
  return saveGeometry(studio, record);
}

export function componentOperations(studio: Studio): Operation[] {
  ensureTables(studio);
  return [
    { id: 'components.catalog', title: '组件定义库', description: '读取已注册的、版本不可覆盖的电缆组件定义。定义只提供语义与能力声明，不会伪造尺寸或制造参数。',
      kind: 'read', parameters: obj({}), execute: async (): Promise<ComponentCatalog> => ({ roles: ROLE_TEMPLATES, definitions: listDefinitions(studio) }) },
    { id: 'components.assembly.get', title: '读取组件装配快照', description: '读取绑定到精确型号版本的不可变组件装配与来源摘要。',
      kind: 'read', parameters: exact, execute: async (params: { spec: string; version: number }) => readAssembly(studio, params.spec, params.version) },
    { id: 'components.assembly.import', title: '从型号版本建立组件快照', description: '把已保存型号中的导体、绝缘、屏蔽、护套、填充和铠装映射为版本锁定组件实例；来源与原型号内容摘要一并保存，不修改原型号。',
      kind: 'write', human_only: true, parameters: selected,
      review: async (params: { spec: string; version?: number }) => ({ title: `从 ${params.spec} 建立组件装配快照`, changes: [], ...(params.version ? { version: params.version } : {}) }),
      execute: async (params: { spec: string; version?: number }, context: Context) => importAssembly(studio, params, context) },
    { id: 'components.assembly.update', title: '修改组件尺寸、材料与制造参数', description: '基于当前组件快照创建新的不可变装配修订。只允许修改白名单 SI 尺寸、材料引用和制造参数，不改写原型号版本或既有装配。',
      kind: 'write', human_only: true, parameters: assemblyUpdateInput,
      review: async (params: { spec: string; version: number }) => ({ title: '修改 ' + params.spec + ' 第 ' + params.version + ' 版的组件装配', changes: [], version: params.version }),
      execute: async (params: Parameters<typeof updateAssembly>[1], context: Context) => updateAssembly(studio, params, context) },
    { id: 'components.assembly.publish', title: '发布组件修订为型号新版本', description: '仅把可映射到原结构表字段的尺寸/制造参数提交给既有型号修订流程；重新校验后生成新草稿型号版本，并为新版本建立组件快照。材料变更或结构表不能表达的参数会明确拒绝。',
      kind: 'write', human_only: true, parameters: publishInput,
      review: async (params: { spec: string; version: number }) => ({ title: '将组件装配修订发布为 ' + params.spec + ' 的新型号版本', changes: [], version: params.version }),
      execute: async (params: { spec: string; version: number; expected_assembly_sha256: string; note: string }, context: Context) => publishAssembly(studio, params, context) },
    { id: 'components.geometry', title: '生成组件关联 CAD', description: '对已保存组件快照调用现有 CadQuery/OpenCASCADE 几何插件，将每个 BRep 实体层绑定到稳定 component UID，并保存不可变 STEP/CAD 工件。未实现的结构明确拒绝。',
      kind: 'run', human_only: true, parameters: geometryInput,
      execute: async (params: { spec: string; version: number; force?: boolean }) => {
        const assembly = readAssembly(studio, params.spec, params.version);
        if (!assembly) fail('COMPONENT_ASSEMBLY_NOT_FOUND', '请先为此型号版本建立组件快照。', 404);
        const entry = studio.library.entry(params.spec, params.version);
        if (entry.content_sha256 !== assembly.source_content_sha256) fail('COMPONENT_SOURCE_MOVED', '型号内容摘要与组件快照不一致；拒绝用其他版本替代。', 409);
        if (!params.force) {
          const saved = readGeometry(studio, assembly.assembly_sha256);
          if (saved) return saved;
        }
        return buildGeometry(studio, assembly, entry);
      } },
    { id: 'components.geometry.get', title: '读取已保存组件 CAD', description: '只读取与组件装配摘要绑定且通过 SHA-256 校验的 CAD/STEP 工件。',
      kind: 'read', parameters: exact, execute: async (params: { spec: string; version: number }) => {
        const assembly = readAssembly(studio, params.spec, params.version);
        return assembly ? readGeometry(studio, assembly.assembly_sha256) : null;
      } },
  ];
}
 }), name: str({ minLength: 1, maxLength: 120 }),
  family: str(), semantic_role: str(), geometry_capability: str(), material_ref: str({ minLength: 1, maxLength: 160 }),
  dimensions_m: opt(map(num())), manufacturing: opt(map(union([str(), num(), bool()]))),
  source: obj({ kind: str(), reference: str({ minLength: 1, maxLength: 500 }), document_revision: opt(str()), page_or_clause: opt(str()), verified_by: opt(str()) }),
  verification: str(), notes: opt(arr(str(), { maxItems: 32 })),
});

function fail(code: string, message: string, status = 422): never {
  throw new StudioError({ code, message }, status);
}
function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90) || 'component';
}
function asRecord(value: unknown): Raw {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Raw : {};
}
function scalarProperties(source: Raw, excluded: Set<string>): Record<string, string | number | boolean> {
  const result: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(source)) {
    if (excluded.has(key) || value === null || value === undefined) continue;
    if (typeof value === 'string' || typeof value === 'boolean') result[key] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) result[key] = value;
  }
  return result;
}
function dimensions(source: Raw, keys: string[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 10) result[key] = value;
  }
  return result;
}
function familyFor(role: string): ComponentDefinition['family'] {
  if (role === 'conductor') return 'electrical';
  if (['metallic_screen', 'metallic_sheath', 'armour'].includes(role)) return 'metallic';
  if (role === 'filler') return 'filling';
  if (role === 'water_blocking') return 'barrier';
  if (['binder', 'tape'].includes(role)) return 'mechanical';
  return 'polymer';
}
function capabilityFor(role: string, form: string, raw: Raw): GeometryCapability {
  if (role === 'conductor') {
    if (form === 'stranded_round') return 'helical_wire';
    if (form === 'sectoral') return 'explicit_profile';
    if (form === 'solid_round') return 'solid_round';
    return 'not_implemented';
  }
  if (form === 'corrugated') return 'not_implemented';
  if (form === 'wires') return 'helical_wire';
  if (form === 'tape') {
    if (raw.tape_application === 'two_tape_gap' && role === 'armour') return 'two_tape';
    if (raw.tape_application === 'single_gap' && raw.overlap == null && role !== 'armour') return 'helical_tape';
    return 'not_implemented';
  }
  if (role === 'armour' || role === 'binder' || (role === 'metallic_sheath' && form !== 'smooth')) return 'not_implemented';
  if (role === 'metallic_screen' && form !== 'smooth') return 'not_implemented';
  if (role === 'filler') return 'profile_offset';
  if (form === 'smooth' || form === 'unspecified') return 'concentric_layer';
  return 'not_implemented';
}
function makeDefinition(role: string, form: string, material: string, raw: Raw): ComponentDefinition {
  const capability = capabilityFor(role, form, raw);
  const notes = capability === 'not_implemented'
    ? ['已登记语义组件；当前 CAD 内核不支持此几何，生成时将明确拒绝，不会生成替代实体。']
    : form === 'stranded_round_compacted'
      ? ['当前 CAD 按设计外径包络表示，不代表真实压实单丝接触形态。']
      : form === 'segmental'
        ? ['当前 CAD 按设计外径包络表示，未建分割缝。']
        : form === 'unspecified' && role === 'conductor'
          ? ['仅表示已声明外径包络；单丝构造未指定，不代表真实绞线实体。'] : [];
  const definition: ComponentDefinition = {
    schema_version: 'cablesim.component-definition/1',
    component_id: 'component/' + slug(role + '-' + form + '-' + (typeof raw.tape_application === 'string' ? raw.tape_application : '') + '-' + material),
    version: '1.0.0', name: `${ROLE_LABELS[role] ?? role} · ${form}`.slice(0, 120),
    family: familyFor(role), semantic_role: role as ComponentRole, geometry_capability: capability,
    material_ref: material, dimensions_m: {}, manufacturing: {}, source: SOURCE,
    verification: 'unverified', notes,
  };
  return definition;
}
function buildAssembly(entry: LibraryEntry, revision: number, actor: string): { assembly: ComponentAssembly; definitions: DefinitionMap } {
  const cable = entry.payload.cable_type as unknown as Raw & { id: string; construction: ComponentAssembly['construction']; cores: Raw[]; common_layers: Raw[] };
  const materials = new Set(entry.payload.materials.map(item => item.id));
  const definitions: DefinitionMap = new Map();
  const instances: ComponentInstance[] = [];
  const add = (rawValue: unknown, role: string, target: 'core' | 'common', coreId: string | null) => {
    const raw = asRecord(rawValue);
    const material = raw.material;
    if (typeof material !== 'string' || !materials.has(material)) fail('COMPONENT_MATERIAL_MISSING', `${role} 的材料引用缺失或不属于此型号版本。`);
    const form = typeof raw.form === 'string' ? raw.form : 'unspecified';
    const definition = makeDefinition(role, form, material, raw);
    const key = `${definition.component_id}@${definition.version}`;
    definitions.set(key, definition);
    const keys = role === 'conductor'
      ? ['diameter', 'nominal_area', 'wire_diameter', 'lay_length', 'mean_wire_diameter']
      : ['thickness', 'corrugation_depth', 'corrugation_pitch', 'wire_diameter', 'lay_length', 'tape_width',
          'nominal_tape_thickness', 'minimum_thickness', 'maximum_thickness', 'mean_thickness', 'mean_wire_diameter',
          'screen_inner_diameter', 'minimum_tape_thickness', 'reverse_binder_width'];
    const dims = dimensions(raw, keys);
    const manufacturing = scalarProperties(raw, new Set(['role', 'material', ...keys]));
    const instance: ComponentInstance = {
      schema_version: 'cablesim.component-instance/1',
      instance_id: `component-instance/${slug(`${entry.id}-v${entry.version}-${target}-${coreId ?? 'common'}-${role}`)}`,
      component_id: definition.component_id, component_version: definition.version,
      semantic_role: role as ComponentRole, target, core_id: coreId,
      material_ref: material, dimensions_m: dims, manufacturing, source: SOURCE,
      definition_digest: digest(definition),
    };
    instances.push(instance);
  };
  if (!Array.isArray(cable.cores) || cable.cores.length < 1 || cable.cores.length > 16) fail('COMPONENT_CORE_COUNT', '组件装配仅接受 1–16 个明确定位的线芯。');
  for (const coreValue of cable.cores) {
    const core = asRecord(coreValue);
    const coreId = typeof core.id === 'string' ? core.id : '';
    if (!coreId) fail('COMPONENT_CORE_ID', '组件装配缺少稳定线芯 ID。');
    add(core.conductor, 'conductor', 'core', coreId);
    const layers = Array.isArray(core.layers) ? core.layers : [];
    for (const layer of layers) add(layer, String(asRecord(layer).role ?? ''), 'core', coreId);
  }
  for (const layer of cable.common_layers ?? []) add(layer, String(asRecord(layer).role ?? ''), 'common', null);
  const corePositions = cable.cores.map(value => {
    const core = asRecord(value);
    return { core_id: String(core.id), x_m: typeof core.x === 'number' ? core.x : 0, z_m: typeof core.z === 'number' ? core.z : 0 };
  });
  const createdAt = new Date().toISOString();
  const base = {
    schema_version: 'cablesim.component-assembly/1' as const,
    assembly_id: `assembly/${slug(entry.id)}-v${Number(entry.version)}-r${revision}`,
    spec_id: entry.id, spec_version: Number(entry.version), revision,
    source_content_sha256: entry.content_sha256,
    source_reference: (entry.source || '来源未提供').slice(0, 4000),
    construction: cable.construction, core_positions: corePositions, instances,
    created_at: createdAt, created_by: actor.slice(0, 120),
  };
  return { assembly: { ...base, assembly_sha256: digest(base) }, definitions };
}
function ensureTables(studio: Studio): void { studio.library.db.exec(TABLES); }
function listDefinitions(studio: Studio): ComponentDefinition[] {
  const rows = studio.library.db.prepare('SELECT body FROM component_definition ORDER BY component_id, version').all() as { body: string }[];
  return rows.map(row => JSON.parse(row.body) as ComponentDefinition);
}
function readAssembly(studio: Studio, spec: string, version: number): ComponentAssembly | null {
  const row = studio.library.db.prepare(
    'SELECT body FROM component_assembly WHERE spec_id = ? AND spec_version = ? ORDER BY revision DESC LIMIT 1',
  ).get(spec, version) as { body: string } | undefined;
  return row ? JSON.parse(row.body) as ComponentAssembly : null;
}
function importAssembly(studio: Studio, params: { spec: string; version?: number }, context: Context): ComponentAssembly {
  const entry = studio.library.entry(params.spec, params.version === undefined ? undefined : params.version);
  const version = Number(entry.version);
  const db = studio.library.db;
  const tx = db.transaction(() => {
    const old = db.prepare('SELECT body, source_content_sha256 FROM component_assembly WHERE spec_id = ? AND spec_version = ? ORDER BY revision DESC LIMIT 1')
      .get(entry.id, version) as { body: string; source_content_sha256: string } | undefined;
    if (old) {
      if (old.source_content_sha256 !== entry.content_sha256) fail('COMPONENT_SOURCE_MOVED', '组件装配已绑定其他型号内容摘要；不能覆盖原快照。', 409);
      return JSON.parse(old.body) as ComponentAssembly;
    }
    const next = db.prepare('SELECT COALESCE(MAX(revision), 0) + 1 AS revision FROM component_assembly WHERE spec_id = ? AND spec_version = ?')
      .get(entry.id, version) as { revision: number };
    const { assembly, definitions } = buildAssembly(entry, next.revision, context.by === 'agent' ? 'Agent' : studio.user);
    for (const definition of definitions.values()) {
      const definitionSha = digest(definition);
      const existing = db.prepare('SELECT definition_sha256 FROM component_definition WHERE component_id = ? AND version = ?')
        .get(definition.component_id, definition.version) as { definition_sha256: string } | undefined;
      if (existing && existing.definition_sha256 !== definitionSha) fail('COMPONENT_VERSION_CONFLICT', `组件版本不可覆盖：${definition.component_id}@${definition.version}`, 409);
      if (!existing) db.prepare('INSERT INTO component_definition (component_id, version, definition_sha256, body, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)')
        .run(definition.component_id, definition.version, definitionSha, JSON.stringify(definition), assembly.created_at, assembly.created_by);
    }
    db.prepare('INSERT INTO component_assembly (assembly_id, spec_id, spec_version, revision, source_content_sha256, assembly_sha256, body, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(assembly.assembly_id, assembly.spec_id, assembly.spec_version, assembly.revision, assembly.source_content_sha256,
        assembly.assembly_sha256, JSON.stringify(assembly), assembly.created_at, assembly.created_by);
    return assembly;
  });
  return tx();
}

const EDITABLE_DIMENSIONS = new Set(DIMENSION_KEYS);
const EDITABLE_MANUFACTURING = new Set([
  'wire_count', 'lay_direction', 'tape_count', 'overlap', 'lay_factor', 'tape_gap',
  'reverse_binder_count', 'insulated_wires', 'minimum_overlap',
]);

function componentTarget(entry: LibraryEntry, instance: ComponentInstance): Raw {
  const cable = entry.payload.cable_type as unknown as Raw & { cores: Raw[]; common_layers: Raw[] };
  const core = instance.target === 'core' ? cable.cores.find(item => item.id === instance.core_id) : null;
  const target = instance.semantic_role === 'conductor'
    ? asRecord(core?.conductor)
    : instance.target === 'core'
      ? asRecord((Array.isArray(core?.layers) ? core.layers : []).find(layer => asRecord(layer).role === instance.semantic_role))
      : asRecord((Array.isArray(cable.common_layers) ? cable.common_layers : []).find(layer => asRecord(layer).role === instance.semantic_role));
  if (!Object.keys(target).length) fail('COMPONENT_INSTANCE_MAPPING_FAILED', '组件实例无法映射回型号结构：' + instance.instance_id, 409);
  return target;
}

function updateAssembly(studio: Studio, params: {
  spec: string; version: number; expected_assembly_sha256: string;
  updates: { instance_id: string; material_ref?: string; dimensions_m?: Record<string, number>; manufacturing?: Record<string, string | number | boolean> }[];
}, context: Context): ComponentAssembly {
  const current = readAssembly(studio, params.spec, params.version);
  if (!current) fail('COMPONENT_ASSEMBLY_NOT_FOUND', '此型号版本尚无组件快照。', 404);
  if (current.assembly_sha256 !== params.expected_assembly_sha256) fail('COMPONENT_ASSEMBLY_MOVED', '组件装配已被其他操作更新；请重新读取后再编辑。', 409);
  const entry = studio.library.entry(params.spec, params.version);
  if (entry.content_sha256 !== current.source_content_sha256) fail('COMPONENT_SOURCE_MOVED', '型号内容摘要与组件快照不一致；拒绝修改。', 409);
  const seen = new Set<string>();
  const byId = new Map(current.instances.map(instance => [instance.instance_id, instance]));
  for (const update of params.updates) {
    if (seen.has(update.instance_id)) fail('COMPONENT_UPDATE_DUPLICATE', '同一组件实例不能在一次提交中重复修改。');
    seen.add(update.instance_id);
    const instance = byId.get(update.instance_id);
    if (!instance) fail('COMPONENT_INSTANCE_UNKNOWN', '组件实例不存在：' + update.instance_id, 404);
    if (update.material_ref && !entry.payload.materials.some(material => material.id === update.material_ref)) {
      fail('COMPONENT_MATERIAL_MISSING', '新材料引用不属于当前型号版本：' + update.material_ref);
    }
    for (const [key, value] of Object.entries(update.dimensions_m ?? {})) {
      if (!EDITABLE_DIMENSIONS.has(key) || !Number.isFinite(value) || value <= 0 || value >= 10) {
        fail('COMPONENT_DIMENSION_INVALID', '尺寸 ' + key + ' 必须是已支持的正 SI 尺寸。');
      }
    }
    for (const [key, value] of Object.entries(update.manufacturing ?? {})) {
      if (!EDITABLE_MANUFACTURING.has(key)) fail('COMPONENT_MANUFACTURING_LOCKED', '制造字段 ' + key + ' 属于组件类型或几何能力，不能在此处修改。');
      if (typeof value === 'number' && !Number.isFinite(value)) fail('COMPONENT_MANUFACTURING_INVALID', '制造参数 ' + key + ' 必须是有限数值。');
      if (key === 'wire_count' || key === 'tape_count' || key === 'reverse_binder_count') {
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) fail('COMPONENT_MANUFACTURING_INVALID', key + ' 必须为正整数。');
      }
      if (key === 'lay_direction' && value !== 'left' && value !== 'right') fail('COMPONENT_MANUFACTURING_INVALID', 'lay_direction 仅允许 left/right。');
      if (key === 'overlap' && (typeof value !== 'number' || value < 0 || value >= 1)) fail('COMPONENT_MANUFACTURING_INVALID', 'overlap 必须在 [0,1) 范围内。');
      if (key === 'lay_factor' && (typeof value !== 'number' || value < 1)) fail('COMPONENT_MANUFACTURING_INVALID', 'lay_factor 不得小于 1。');
      if (key === 'insulated_wires' && typeof value !== 'boolean') fail('COMPONENT_MANUFACTURING_INVALID', 'insulated_wires 必须为布尔值。');
    }
    const materialChanged = Boolean(update.material_ref && update.material_ref !== instance.material_ref);
    const dimensionsChanged = Object.entries(update.dimensions_m ?? {}).some(([key, value]) => instance.dimensions_m[key] !== value);
    const manufacturingChanged = Object.entries(update.manufacturing ?? {}).some(([key, value]) => instance.manufacturing[key] !== value);
    if (!materialChanged && !dimensionsChanged && !manufacturingChanged) {
      fail('COMPONENT_UPDATE_EMPTY', '组件修改没有产生材料、尺寸或制造参数变化。');
    }
  }
  const newDefinitions = new Map<string, ComponentDefinition>();
  const instances = current.instances.map(instance => {
    const update = params.updates.find(item => item.instance_id === instance.instance_id);
    if (!update) return instance;
    let next: ComponentInstance = {
      ...instance,
      dimensions_m: { ...instance.dimensions_m, ...(update.dimensions_m ?? {}) },
      manufacturing: { ...instance.manufacturing, ...(update.manufacturing ?? {}) },
    };
    if (update.material_ref && update.material_ref !== instance.material_ref) {
      const definition = makeDefinition(instance.semantic_role, String(next.manufacturing.form ?? 'unspecified'), update.material_ref, next.manufacturing);
      newDefinitions.set(definition.component_id + '@' + definition.version, definition);
      next = { ...next, component_id: definition.component_id, component_version: definition.version,
        material_ref: update.material_ref, definition_digest: digest(definition) };
    }
    return next;
  });
  const createdAt = new Date().toISOString();
  const revision = current.revision + 1;
  const base = {
    ...current, assembly_id: 'assembly/' + slug(params.spec) + '-v' + params.version + '-r' + revision,
    revision, instances, created_at: createdAt, created_by: context.by === 'agent' ? 'Agent' : studio.user,
  };
  const assembly: ComponentAssembly = { ...base, assembly_sha256: digest(base) };
  const db = studio.library.db;
  db.transaction(() => {
    for (const definition of newDefinitions.values()) {
      const definitionSha = digest(definition);
      const existing = db.prepare('SELECT definition_sha256 FROM component_definition WHERE component_id = ? AND version = ?')
        .get(definition.component_id, definition.version) as { definition_sha256: string } | undefined;
      if (existing && existing.definition_sha256 !== definitionSha) fail('COMPONENT_VERSION_CONFLICT', '组件定义版本不可覆盖：' + definition.component_id + '@' + definition.version, 409);
      if (!existing) db.prepare('INSERT INTO component_definition (component_id, version, definition_sha256, body, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)')
        .run(definition.component_id, definition.version, definitionSha, JSON.stringify(definition), assembly.created_at, assembly.created_by);
    }
    db.prepare('INSERT INTO component_assembly (assembly_id, spec_id, spec_version, revision, source_content_sha256, assembly_sha256, body, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(assembly.assembly_id, assembly.spec_id, assembly.spec_version, assembly.revision, assembly.source_content_sha256,
        assembly.assembly_sha256, JSON.stringify(assembly), assembly.created_at, assembly.created_by);
  })();
  return assembly;
}

function applyAssembly(entry: LibraryEntry, assembly: ComponentAssembly): LibraryEntry {
  const copy = JSON.parse(JSON.stringify(entry)) as LibraryEntry;
  for (const instance of assembly.instances) {
    const target = componentTarget(copy, instance);
    if (!copy.payload.materials.some(material => material.id === instance.material_ref)) fail('COMPONENT_MATERIAL_MISSING', '组件引用的材料不属于当前型号版本：' + instance.material_ref);
    Object.assign(target, instance.dimensions_m, instance.manufacturing, { material: instance.material_ref });
  }
  return copy;
}

function structureValuesFromAssembly(entry: LibraryEntry, assembly: ComponentAssembly): Record<string, number> {
  const values: Record<string, number> = {};
  const put = (field: string, value: number, scale: number) => {
    const tableValue = value * scale;
    if (!Number.isFinite(tableValue) || tableValue <= 0) fail('COMPONENT_PUBLISH_VALUE_INVALID', '组件参数无法转换为有效结构表数值：' + field);
    if (field in values && Math.abs(values[field] - tableValue) > 1e-9) {
      fail('COMPONENT_PUBLISH_NONUNIFORM', '多个线芯的 ' + field + ' 不一致；当前型号结构表无法表达逐芯差异。');
    }
    values[field] = tableValue;
  };
  for (const instance of assembly.instances) {
    const original = componentTarget(entry, instance);
    if (instance.material_ref !== original.material) fail('COMPONENT_PUBLISH_MATERIAL_UNSUPPORTED', '产品型号修订接口尚不能更换材料；材料变更保留在组件装配草稿中，未发布为型号版本。');
    const dimensionField = (key: string): { field: string; scale: number } | null => {
      if (instance.semantic_role === 'conductor') {
        const fields: Record<string, { field: string; scale: number }> = {
          diameter: { field: 'conductor_diameter', scale: 1000 },
          nominal_area: { field: 'area', scale: 1e6 },
          wire_diameter: { field: 'conductor_wire_diameter', scale: 1000 },
        };
        return fields[key] ?? null;
      }
      if (instance.semantic_role === 'conductor_screen' && key === 'thickness') return { field: 'conductor_screen_thickness', scale: 1000 };
      if (instance.semantic_role === 'insulation' && key === 'thickness') return { field: 'insulation_thickness', scale: 1000 };
      if (instance.semantic_role === 'insulation_screen' && key === 'thickness') return { field: 'insulation_screen_thickness', scale: 1000 };
      if (instance.semantic_role === 'metallic_screen') {
        if (key === 'nominal_tape_thickness' || key === 'thickness') return { field: 'screen_tape_thickness', scale: 1000 };
        if (key === 'tape_width') return { field: 'screen_tape_width', scale: 1000 };
      }
      if (instance.semantic_role === 'binder' && key === 'thickness') return { field: 'binder_thickness', scale: 1000 };
      if (instance.semantic_role === 'bedding' && key === 'thickness') return { field: 'bedding_thickness', scale: 1000 };
      if (instance.semantic_role === 'oversheath' && key === 'thickness') return { field: 'oversheath_thickness', scale: 1000 };
      if (instance.semantic_role === 'armour') {
        if (instance.manufacturing.form === 'tape') {
          if (key === 'nominal_tape_thickness' || key === 'thickness') return { field: 'armour_tape_thickness', scale: 1000 };
          if (key === 'tape_width') return { field: 'armour_tape_width', scale: 1000 };
        }
        if (key === 'wire_diameter') return { field: 'armour_wire_diameter', scale: 1000 };
      }
      return null;
    };
    for (const [key, value] of Object.entries(instance.dimensions_m)) {
      if (original[key] === value) continue;
      const mapping = dimensionField(key);
      if (!mapping) fail('COMPONENT_PUBLISH_FIELD_UNSUPPORTED', '型号结构表不能表达组件字段 ' + instance.semantic_role + '.' + key + '；修订仍保留在组件装配中。');
      if (mapping.field === 'area') fail('COMPONENT_PUBLISH_IDENTITY_LOCKED', '标称截面属于型号身份，不能通过组件装配修改；请另建规格。');
      put(mapping.field, value, mapping.scale);
    }
    for (const [key, value] of Object.entries(instance.manufacturing)) {
      if (original[key] === value) continue;
      if (instance.semantic_role === 'conductor' && key === 'wire_count') put('conductor_wire_count', Number(value), 1);
      else if (instance.semantic_role === 'conductor' && key === 'r20') put('r20', Number(value), 1000);
      else if (instance.semantic_role === 'metallic_screen' && key === 'overlap') put('screen_tape_overlap', Number(value), 100);
      else if (instance.semantic_role === 'armour' && key === 'wire_count') put('armour_wire_count', Number(value), 1);
      else fail('COMPONENT_PUBLISH_FIELD_UNSUPPORTED', '型号结构表不能表达制造参数 ' + instance.semantic_role + '.' + key + '；修订仍保留在组件装配中。');
    }
  }
  if (!Object.keys(values).length) fail('COMPONENT_PUBLISH_UNCHANGED', '当前组件修订没有可发布到型号结构表的变化。');
  return values;
}

async function publishAssembly(studio: Studio, params: { spec: string; version: number; expected_assembly_sha256: string; note: string }, context: Context) {
  const assembly = readAssembly(studio, params.spec, params.version);
  if (!assembly) fail('COMPONENT_ASSEMBLY_NOT_FOUND', '此型号版本尚无组件快照。', 404);
  if (assembly.assembly_sha256 !== params.expected_assembly_sha256) fail('COMPONENT_ASSEMBLY_MOVED', '组件装配已更新；请重新读取后发布。', 409);
  const entry = studio.library.entry(params.spec, params.version);
  if (entry.content_sha256 !== assembly.source_content_sha256) fail('COMPONENT_SOURCE_MOVED', '型号内容摘要与组件快照不一致；拒绝发布。', 409);
  if (!params.note.trim()) fail('COMPONENT_PUBLISH_NOTE_REQUIRED', '请填写本次型号修订原因。');
  const revision = studio.operations.get('library.revise');
  if (!revision) fail('COMPONENT_PUBLISH_UNAVAILABLE', '型号版本修订操作不可用。', 503);
  const values = structureValuesFromAssembly(entry, assembly);
  const result = await revision.execute({ spec: params.spec, version: params.version, values, note: params.note.trim() }, context) as { version: { number: number } };
  const nextAssembly = importAssembly(studio, { spec: params.spec, version: result.version.number }, context);
  return { spec: params.spec, previous_version: params.version, version: result.version.number, assembly: nextAssembly };
}
function geometryDirectory(studio: Studio, assemblySha: string): string {
  return join(studio.home, 'component-cad', assemblySha);
}
function safeDirectory(path: string): void {
  const info = lstatSync(path);
  if (!info.isDirectory() || info.isSymbolicLink()) fail('COMPONENT_CAD_PATH_INVALID', '组件 CAD 缓存目录不是受信任的普通目录。', 409);
}
function readGeometry(studio: Studio, assemblySha: string): ComponentGeometry | null {
  const row = studio.library.db.prepare(
    'SELECT artifact_sha256, file_name FROM component_geometry WHERE assembly_sha256 = ? ORDER BY created_at DESC, artifact_sha256 DESC LIMIT 1',
  ).get(assemblySha) as { artifact_sha256: string; file_name: string } | undefined;
  if (!row) return null;
  if (!/^[a-f0-9]{64}\\.json$/.test(row.file_name)) fail('COMPONENT_CAD_PATH_INVALID', '组件 CAD 文件名无效。', 409);
  const directory = geometryDirectory(studio, assemblySha);
  safeDirectory(directory);
  const path = join(directory, row.file_name);
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 512 * 1024 * 1024) fail('COMPONENT_CAD_PATH_INVALID', '组件 CAD 工件不是受信任的普通文件或超过大小限制。', 409);
  const record = JSON.parse(readFileSync(path, 'utf-8')) as ComponentGeometry;
  const { artifact_sha256: artifact, ...base } = record;
  if (artifact !== row.artifact_sha256 || record.assembly_sha256 !== assemblySha || digest(base) !== artifact) {
    fail('COMPONENT_CAD_CORRUPT', '已保存的组件 CAD 工件摘要不匹配；未显示替代模型。', 409);
  }
  return record;
}
function saveGeometry(studio: Studio, record: ComponentGeometry): ComponentGeometry {
  const directory = geometryDirectory(studio, record.assembly_sha256);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  safeDirectory(directory);
  const fileName = `${record.artifact_sha256}.json`;
  const target = join(directory, fileName);
  if (!existsSync(target)) {
    const stage = join(directory, `.${fileName}.${randomBytes(8).toString('hex')}.part`);
    writeFileSync(stage, JSON.stringify(record), { flag: 'wx', mode: 0o600 });
    try { linkSync(stage, target); }
    catch (error) { if (!existsSync(target)) throw error; }
    finally { if (existsSync(stage)) unlinkSync(stage); }
  }
  studio.library.db.prepare('INSERT OR IGNORE INTO component_geometry (artifact_sha256, assembly_sha256, manifest_sha256, file_name, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(record.artifact_sha256, record.assembly_sha256, record.method.manifest_sha256, fileName, new Date().toISOString());
  return record;
}
async function buildGeometry(studio: Studio, assembly: ComponentAssembly, entry: LibraryEntry): Promise<ComponentGeometry> {
  const definitions = new Map(listDefinitions(studio).map(item => [`${item.component_id}@${item.version}`, item]));
  const unsupported = assembly.instances.map(instance => ({ instance, definition: definitions.get(`${instance.component_id}@${instance.component_version}`) }))
    .filter(({ instance, definition }) => !definition || definition.geometry_capability === 'not_implemented'
      || (instance.semantic_role === 'conductor' && !['solid_round', 'stranded_round', 'sectoral'].includes(String(instance.manufacturing.form)))
      || (instance.manufacturing.form === 'tape' && (instance.manufacturing.tape_application !== 'single_gap' && instance.manufacturing.tape_application !== 'two_tape_gap'
        || Number(instance.manufacturing.overlap ?? 0) > 0)));
  if (unsupported.length) {
    const names = unsupported.map(item => item.definition?.name ?? item.instance.component_id).join('、');
    fail('COMPONENT_GEOMETRY_UNSUPPORTED', `以下组件已登记但尚无真实 CAD 几何实现：${names}。未生成替代实体。`);
  }
  const materialized = applyAssembly(entry, assembly);
  const built = await studio.core.call<any>('product.geometry', { entry: materialized });
  const sourceLayers = built?.model?.layers;
  if (!Array.isArray(sourceLayers) || sourceLayers.length !== assembly.instances.length) {
    fail('COMPONENT_GEOMETRY_MAPPING_FAILED', 'CAD 实体层数与已锁定组件实例不一致，未发布模型。', 409);
  }
  const used = new Set<string>();
  const layers = sourceLayers.map((layer: Raw) => {
    const target = asRecord(layer.source_target);
    const match = assembly.instances.find(instance => !used.has(instance.instance_id)
      && instance.semantic_role === layer.role
      && (target.scope === 'core'
        ? instance.target === 'core' && instance.core_id === target.core_id
        : target.scope === 'common' && instance.target === 'common'));
    if (!match) fail('COMPONENT_GEOMETRY_MAPPING_FAILED', `CAD 层 ${String(layer.role)} 无法映射到稳定组件实例 UID。`, 409);
    used.add(match.instance_id);
    return { ...layer, component_uid: match.instance_id, component_instance_id: match.instance_id,
      component_id: match.component_id, component_version: match.component_version, definition_digest: match.definition_digest };
  });
  if (used.size !== assembly.instances.length) fail('COMPONENT_GEOMETRY_MAPPING_FAILED', '有组件实例没有对应的 BRep 实体层，未发布模型。', 409);
  const componentRegions = layers.map((layer: Raw) => ({
    uid: String(layer.component_uid), entity_uid: String(layer.entity), component_instance_id: String(layer.component_instance_id),
    component_id: String(layer.component_id), component_version: String(layer.component_version),
    definition_digest: String(layer.definition_digest), role: String(layer.role), material_ref: String(layer.material),
  }));
  const recordBase = {
    schema: 'cablesim.component-cad/1' as const,
    spec: entry.id, version: Number(entry.version), content_sha256: entry.content_sha256,
    assembly_id: assembly.assembly_id, assembly_sha256: assembly.assembly_sha256,
    method: built.method, warnings: built.warnings ?? [], environment: built.environment ?? {},
    model: { ...built.model, layers, component_regions: componentRegions, assembly_sha256: assembly.assembly_sha256 },
  };
  const record = { ...recordBase, artifact_sha256: digest(recordBase) } as ComponentGeometry;
  return saveGeometry(studio, record);
}

export function componentOperations(studio: Studio): Operation[] {
  ensureTables(studio);
  return [
    { id: 'components.catalog', title: '组件定义库', description: '读取已注册的、版本不可覆盖的电缆组件定义。定义只提供语义与能力声明，不会伪造尺寸或制造参数。',
      kind: 'read', parameters: obj({}), execute: async (): Promise<ComponentCatalog> => ({ roles: ROLE_TEMPLATES, definitions: listDefinitions(studio) }) },
    { id: 'components.assembly.get', title: '读取组件装配快照', description: '读取绑定到精确型号版本的不可变组件装配与来源摘要。',
      kind: 'read', parameters: exact, execute: async (params: { spec: string; version: number }) => readAssembly(studio, params.spec, params.version) },
    { id: 'components.assembly.import', title: '从型号版本建立组件快照', description: '把已保存型号中的导体、绝缘、屏蔽、护套、填充和铠装映射为版本锁定组件实例；来源与原型号内容摘要一并保存，不修改原型号。',
      kind: 'write', human_only: true, parameters: selected,
      review: async (params: { spec: string; version?: number }) => ({ title: `从 ${params.spec} 建立组件装配快照`, changes: [], ...(params.version ? { version: params.version } : {}) }),
      execute: async (params: { spec: string; version?: number }, context: Context) => importAssembly(studio, params, context) },
    { id: 'components.assembly.update', title: '修改组件尺寸、材料与制造参数', description: '基于当前组件快照创建新的不可变装配修订。只允许修改白名单 SI 尺寸、材料引用和制造参数，不改写原型号版本或既有装配。',
      kind: 'write', human_only: true, parameters: assemblyUpdateInput,
      review: async (params: { spec: string; version: number }) => ({ title: '修改 ' + params.spec + ' 第 ' + params.version + ' 版的组件装配', changes: [], version: params.version }),
      execute: async (params: Parameters<typeof updateAssembly>[1], context: Context) => updateAssembly(studio, params, context) },
    { id: 'components.assembly.publish', title: '发布组件修订为型号新版本', description: '仅把可映射到原结构表字段的尺寸/制造参数提交给既有型号修订流程；重新校验后生成新草稿型号版本，并为新版本建立组件快照。材料变更或结构表不能表达的参数会明确拒绝。',
      kind: 'write', human_only: true, parameters: publishInput,
      review: async (params: { spec: string; version: number }) => ({ title: '将组件装配修订发布为 ' + params.spec + ' 的新型号版本', changes: [], version: params.version }),
      execute: async (params: { spec: string; version: number; expected_assembly_sha256: string; note: string }, context: Context) => publishAssembly(studio, params, context) },
    { id: 'components.geometry', title: '生成组件关联 CAD', description: '对已保存组件快照调用现有 CadQuery/OpenCASCADE 几何插件，将每个 BRep 实体层绑定到稳定 component UID，并保存不可变 STEP/CAD 工件。未实现的结构明确拒绝。',
      kind: 'run', human_only: true, parameters: geometryInput,
      execute: async (params: { spec: string; version: number; force?: boolean }) => {
        const assembly = readAssembly(studio, params.spec, params.version);
        if (!assembly) fail('COMPONENT_ASSEMBLY_NOT_FOUND', '请先为此型号版本建立组件快照。', 404);
        const entry = studio.library.entry(params.spec, params.version);
        if (entry.content_sha256 !== assembly.source_content_sha256) fail('COMPONENT_SOURCE_MOVED', '型号内容摘要与组件快照不一致；拒绝用其他版本替代。', 409);
        if (!params.force) {
          const saved = readGeometry(studio, assembly.assembly_sha256);
          if (saved) return saved;
        }
        return buildGeometry(studio, assembly, entry);
      } },
    { id: 'components.geometry.get', title: '读取已保存组件 CAD', description: '只读取与组件装配摘要绑定且通过 SHA-256 校验的 CAD/STEP 工件。',
      kind: 'read', parameters: exact, execute: async (params: { spec: string; version: number }) => {
        const assembly = readAssembly(studio, params.spec, params.version);
        return assembly ? readGeometry(studio, assembly.assembly_sha256) : null;
      } },
  ];
}
