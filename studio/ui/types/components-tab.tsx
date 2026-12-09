import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import type { ComponentAssembly, ComponentCatalog, ComponentGeometry, ComponentInstance } from '@shared/component-types';
import type { SpecView } from '@shared/types';
import { ROLE_NAMES } from '@shared/format';
import { buildCableDxf } from '@shared/component-dxf';
import { cableShape } from '@shared/geometry';
import { CadViewport, download } from '@/components/product-cad';
import { CanvasFrame } from '@/kit/workbench/canvas';
import { SectionFigure } from './section-figure';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/state/api';
import { queryClient } from '@/state/queries';

interface Props { view: SpecView }
const capabilityNames: Record<string, string> = {
  solid_round: '圆形实体/包络', concentric_layer: '同心连续层', profile_offset: '轮廓偏置',
  helical_wire: '螺旋线/丝', helical_tape: '螺旋带', two_tape: '双带结构',
  explicit_profile: '显式轮廓', corrugated_shell: '周期波纹金属护套 BRep', not_implemented: '尚未实现',
};
const dimensionNames: Record<string, string> = {
  diameter: '外径', nominal_area: '标称截面积', thickness: '厚度', corrugation_depth: '波纹深度',
  corrugation_pitch: '波纹节距', wire_diameter: '单丝直径', lay_length: '绞合节距',
  tape_width: '带宽', nominal_tape_thickness: '带材厚度',
};
function dimensionsText(instance: ComponentInstance): string {
  return Object.entries(instance.dimensions_m).map(([key, value]) => key === 'nominal_area'
    ? (dimensionNames[key] ?? key) + ' ' + (value * 1e6).toFixed(2) + ' mm²'
    : (dimensionNames[key] ?? key) + ' ' + (value * 1000).toFixed(3) + ' mm').join(' · ');
}
function manufacturingText(instance: ComponentInstance): string {
  const keys = ['form', 'wire_count', 'lay_direction', 'tape_application', 'tape_count', 'overlap', 'lay_factor', 'tape_gap', 'minimum_overlap', 'reverse_binder_count', 'sector_angle_deg', 'sector_rotation_deg'];
  return Object.entries(instance.manufacturing).filter(([key]) => keys.includes(key))
    .map(([key, value]) => key + ': ' + String(value)).join(' · ');
}
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : '操作失败，请查看服务端日志。';
}

const editableManufacturing = new Set(['wire_count', 'tape_count', 'overlap', 'lay_factor', 'tape_gap', 'reverse_binder_count', 'minimum_overlap', 'insulated_wires', 'sector_angle_deg', 'sector_rotation_deg']);
const numericManufacturing = new Set(['wire_count', 'tape_count', 'overlap', 'lay_factor', 'tape_gap', 'reverse_binder_count', 'minimum_overlap', 'sector_angle_deg', 'sector_rotation_deg']);
const dimensionScale = (key: string) => key === 'nominal_area' ? 1e6 : 1000;

function parseDefinitionObject<T>(input: string, label: string, isValue: (value: unknown) => value is T): Record<string, T> {
  let parsed: unknown;
  try { parsed = JSON.parse(input); }
  catch { throw new Error(label + '不是有效的 JSON。'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(label + '须为 JSON 对象。');
  }
  const entries = Object.entries(parsed);
  for (const [key, value] of entries) if (!isValue(value)) {
    throw new Error(label + '的字段「' + key + '」值无效。');
  }
  return Object.fromEntries(entries) as Record<string, T>;
}

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isManufacturingValue = (value: unknown): value is string | boolean | number =>
  typeof value === 'string' || typeof value === 'boolean' || isFiniteNumber(value);
function materializedCable(view: SpecView, assembly: ComponentAssembly | null) {
  const cable = JSON.parse(JSON.stringify(view.entry.payload.cable_type)) as typeof view.entry.payload.cable_type;
  if (!assembly) return cable;
  for (const instance of assembly.instances) {
    const core = instance.target === 'core' ? cable.cores.find(item => item.id === instance.core_id) : undefined;
    let target: Record<string, unknown> | undefined;
    const sourceKey = instance.source_key ?? (instance.target === 'core' && instance.semantic_role === 'conductor' ? 'conductor'
      : instance.target === 'core' ? 'layer:' + (core?.layers.findIndex(layer => layer.role === instance.semantic_role) ?? -1)
        : 'common:' + cable.common_layers.findIndex(layer => layer.role === instance.semantic_role));
    const isConductor = instance.target === 'core' && sourceKey === 'conductor';
    if (isConductor) target = core?.conductor as unknown as Record<string, unknown>;
    else if (instance.target === 'core' && sourceKey.startsWith('layer:')) {
      const index = Number(sourceKey.slice('layer:'.length));
      target = Number.isSafeInteger(index) && index >= 0 ? core?.layers[index] as unknown as Record<string, unknown> : undefined;
    } else if (instance.target === 'common' && sourceKey.startsWith('common:')) {
      const index = Number(sourceKey.slice('common:'.length));
      target = Number.isSafeInteger(index) && index >= 0 ? cable.common_layers[index] as unknown as Record<string, unknown> : undefined;
    }
    if (!target || (isConductor ? instance.semantic_role !== 'conductor' : target.role !== instance.semantic_role)) throw new Error('组件实例无法映射到原始型号结构：' + instance.instance_id);
    Object.assign(target, instance.dimensions_m, instance.manufacturing, { material: instance.material_ref });
  }
  return cable;
}

export function ComponentsTab({ view }: Props) {
  const spec = view.spec.id;
  const version = view.version.number;
  const navigate = useNavigate();
  const assemblyKey = ['components', 'assembly', spec, version] as const;
  const geometryKey = ['components', 'geometry', spec, version] as const;
  const [selectedInstance, setSelectedInstance] = useState<string | null>(null);
  const [isolated, setIsolated] = useState(false);
  const [cutaway, setCutaway] = useState(true);
  const [hiddenEntities, setHiddenEntities] = useState<string[]>([]);
  const [draftDimensions, setDraftDimensions] = useState<Record<string, string>>({});
  const [draftManufacturing, setDraftManufacturing] = useState<Record<string, string>>({});
  const [draftMaterialRef, setDraftMaterialRef] = useState('');
  const [draftComponentKey, setDraftComponentKey] = useState('');
  const [draftLayDirection, setDraftLayDirection] = useState('');
  const [publishNote, setPublishNote] = useState('根据组件装配修订');
  const [newComponentName, setNewComponentName] = useState('');
  const [newComponentId, setNewComponentId] = useState('component/custom-part');
  const [newComponentVersion, setNewComponentVersion] = useState('1.0.0');
  const [newComponentRole, setNewComponentRole] = useState('insulation');
  const [newComponentCapability, setNewComponentCapability] = useState('concentric_layer');
  const [newComponentMaterial, setNewComponentMaterial] = useState('');
  const [newComponentSource, setNewComponentSource] = useState('');
  const [newComponentSourceKind, setNewComponentSourceKind] = useState('engineer');
  const [newComponentDocumentRevision, setNewComponentDocumentRevision] = useState('');
  const [newComponentClause, setNewComponentClause] = useState('');
  const [newComponentVerification, setNewComponentVerification] = useState('unverified');
  const [newComponentDimensions, setNewComponentDimensions] = useState('{}');
  const [newComponentManufacturing, setNewComponentManufacturing] = useState('{\n  "form": "smooth"\n}');
  const assemblyQuery = useQuery({
    queryKey: assemblyKey,
    queryFn: () => api.op<ComponentAssembly | null>('components.assembly.get', { spec, version }),
    staleTime: Infinity,
  });
  const catalogQuery = useQuery({
    queryKey: ['components', 'catalog'],
    queryFn: () => api.op<ComponentCatalog>('components.catalog', {}),
    staleTime: Infinity,
  });
  const geometryQuery = useQuery({
    queryKey: geometryKey,
    queryFn: () => api.op<ComponentGeometry | null>('components.geometry.get', { spec, version }),
    enabled: Boolean(assemblyQuery.data),
    staleTime: Infinity,
  });
  const importMutation = useMutation({
    mutationFn: () => api.op<ComponentAssembly>('components.assembly.import', { spec, version }),
    onSuccess: assembly => {
      queryClient.setQueryData(assemblyKey, assembly);
      void queryClient.invalidateQueries({ queryKey: ['components', 'catalog'] });
    },
  });
  const registerMutation = useMutation({
    mutationFn: () => {
      const family = newComponentRole === 'conductor' ? 'electrical'
        : ['metallic_screen', 'metallic_sheath', 'armour'].includes(newComponentRole) ? 'metallic'
          : newComponentRole === 'filler' ? 'filling' : newComponentRole === 'water_blocking' ? 'barrier'
            : ['binder', 'tape'].includes(newComponentRole) ? 'mechanical' : 'polymer';
      return api.op<ComponentCatalog['definitions'][number]>('components.definition.register', {
        component_id: newComponentId, version: newComponentVersion, name: newComponentName, family,
        semantic_role: newComponentRole, geometry_capability: newComponentCapability, material_ref: newComponentMaterial,
        dimensions_m: parseDefinitionObject(newComponentDimensions, '尺寸', isFiniteNumber),
        manufacturing: parseDefinitionObject(newComponentManufacturing, '制造参数', isManufacturingValue),
        source: { kind: newComponentSourceKind, reference: newComponentSource.trim(),
          ...(newComponentDocumentRevision.trim() ? { document_revision: newComponentDocumentRevision.trim() } : {}),
          ...(newComponentClause.trim() ? { page_or_clause: newComponentClause.trim() } : {}) },
        verification: newComponentVerification,
      });
    },
    onSuccess: () => {
      setNewComponentName('');
      void queryClient.invalidateQueries({ queryKey: ['components', 'catalog'] });
    },
  });
  const publishMutation = useMutation({
    mutationFn: () => {
      if (!assembly) throw new Error('请先建立组件快照。');
      return api.op<{ spec: string; previous_version: number; version: number; assembly: ComponentAssembly }>(
        'components.assembly.publish', { spec, version, expected_assembly_sha256: assembly.assembly_sha256, note: publishNote });
    },
    onSuccess: result => {
      void queryClient.invalidateQueries({ queryKey: ['library'] });
      void queryClient.invalidateQueries({ queryKey: ['components', 'catalog'] });
      void navigate({ to: '/library/$seriesId', params: { seriesId: view.series.id }, search: { spec, version: result.version } });
    },
  });
  const geometryMutation = useMutation({
    mutationFn: (force: boolean) => api.op<ComponentGeometry>('components.geometry', { spec, version, force }),
    onSuccess: geometry => queryClient.setQueryData(geometryKey, geometry),
  });
  const updateMutation = useMutation({
    mutationFn: () => {
      if (!assembly || !selected) throw new Error('请先选择一个组件实例。');
      const dimensions_m = Object.fromEntries(Object.entries(draftDimensions).filter(([, value]) => value.trim() !== '')
        .map(([key, value]) => [key, Number(value) / dimensionScale(key)]));
      const manufacturing = Object.fromEntries(Object.entries(draftManufacturing).filter(([, value]) => value.trim() !== '')
        .map(([key, value]) => [key, key === 'insulated_wires' ? value === 'true' : numericManufacturing.has(key) ? Number(value) : value]));
      if (draftLayDirection && draftLayDirection !== selected.manufacturing.lay_direction) manufacturing.lay_direction = draftLayDirection;
      const [component_id, component_version] = draftComponentKey.split('@');
      return api.op<ComponentAssembly>('components.assembly.update', { spec, version, expected_assembly_sha256: assembly.assembly_sha256,
        updates: [{ instance_id: selected.instance_id,
          ...(draftComponentKey !== selected.component_id + '@' + selected.component_version ? { component_id, component_version } : {}),
          ...(draftMaterialRef !== selected.material_ref ? { material_ref: draftMaterialRef } : {}),
          ...(Object.keys(dimensions_m).length ? { dimensions_m } : {}), ...(Object.keys(manufacturing).length ? { manufacturing } : {}) }] });
    },
    onSuccess: next => {
      queryClient.setQueryData(assemblyKey, next);
      void queryClient.invalidateQueries({ queryKey: geometryKey });
      void queryClient.invalidateQueries({ queryKey: ['components', 'catalog'] });
    },
  });
  const assembly = assemblyQuery.data ?? null;
  const definitions = catalogQuery.data?.definitions ?? [];
  const definitionByKey = useMemo(() => new Map(definitions.map(item => [item.component_id + '@' + item.version, item])), [definitions]);
  const unsupported = assembly?.instances.filter(instance => !definitionByKey.has(instance.component_id + '@' + instance.component_version)
    || definitionByKey.get(instance.component_id + '@' + instance.component_version)?.geometry_capability === 'not_implemented'
    || (instance.semantic_role === 'conductor' && !['solid_round', 'stranded_round', 'sectoral'].includes(String(instance.manufacturing.form)))
    || (instance.manufacturing.form === 'tape' && (instance.manufacturing.tape_application !== 'single_gap' && instance.manufacturing.tape_application !== 'two_tape_gap'
      || Number(instance.manufacturing.overlap ?? 0) > 0))) ?? [];
  const selected = assembly?.instances.find(instance => instance.instance_id === selectedInstance) ?? null;
  const compatibleDefinitions = definitions.filter(item => selected && item.semantic_role === selected.semantic_role
    && view.entry.payload.materials.some(material => material.id === item.material_ref));
  const geometry = geometryQuery.data?.assembly_sha256 === assemblyQuery.data?.assembly_sha256 ? geometryQuery.data : null;
  const selectedLayer = geometry?.model.layers.find(layer => layer.component_instance_id === selectedInstance);
  const draftChanged = Boolean(selected && (draftMaterialRef !== selected.material_ref
    || draftComponentKey !== selected.component_id + '@' + selected.component_version
    || draftLayDirection !== (typeof selected.manufacturing.lay_direction === 'string' ? selected.manufacturing.lay_direction : '')
    || Object.entries(draftDimensions).some(([key, value]) => value.trim() !== '' && Number(value) / dimensionScale(key) !== selected.dimensions_m[key])
    || Object.entries(draftManufacturing).some(([key, value]) => value.trim() !== '' && String(selected.manufacturing[key]) !== value)));
  useEffect(() => {
    if (!selected) { setDraftDimensions({}); setDraftManufacturing({}); setDraftMaterialRef(''); setDraftLayDirection(''); setDraftComponentKey(''); return; }
    setDraftMaterialRef(selected.material_ref);
    setDraftComponentKey(selected.component_id + '@' + selected.component_version);
    setDraftLayDirection(typeof selected.manufacturing.lay_direction === 'string' ? selected.manufacturing.lay_direction : '');
    setDraftDimensions(Object.fromEntries(Object.entries(selected.dimensions_m).map(([key, value]) => [key, String(value * dimensionScale(key))])));
    setDraftManufacturing(Object.fromEntries(Object.entries(selected.manufacturing).filter(([key, value]) => editableManufacturing.has(key)
      && (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean'))
      .map(([key, value]) => [key, String(value)])));
  }, [selectedInstance, assembly?.assembly_sha256]);
  const materialized = useMemo(() => {
    try { return { cable: materializedCable(view, assembly), error: '' }; }
    catch (error) { return { cable: null, error: errorText(error) }; }
  }, [view, assembly]);
  const section = useMemo(() => {
    if (!materialized.cable) return { shape: null, error: materialized.error };
    try { return { shape: cableShape(materialized.cable, view.entry.payload.materials), error: '' }; }
    catch (error) { return { shape: null, error: errorText(error) }; }
  }, [materialized, view.entry.payload.materials]);
  const dxf = useMemo(() => {
    if (!materialized.cable) return { text: null, error: materialized.error };
    try { return { text: buildCableDxf(materialized.cable, view.entry.payload.materials, view.spec.name), error: null as string | null }; }
    catch (error) { return { text: null as string | null, error: errorText(error) }; }
  }, [materialized, view.entry.payload.materials, view.spec.name]);
  const fileBase = (view.spec.key + '_v' + version).replace(/[^A-Za-z0-9._-]/g, '_');
  const importError = importMutation.error ? errorText(importMutation.error) : null;
  const geometryError = geometryMutation.error ? errorText(geometryMutation.error) : null;
  const updateError = updateMutation.error ? errorText(updateMutation.error) : null;

  if (assemblyQuery.isLoading) return <div className="p-4 text-sm text-ink-2">正在读取组件快照…</div>;
  if (assemblyQuery.error) return <Alert variant="destructive" className="m-4"><AlertTitle>组件库读取失败</AlertTitle><AlertDescription>{errorText(assemblyQuery.error)}</AlertDescription></Alert>;

  return <div className="flex min-h-0 flex-col gap-3 p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2"><h3 className="text-sm font-semibold">结构组件库</h3><Badge variant="outline">型号 v{version}</Badge></div>
        <p className="mt-1 text-xs text-ink-2">每个组件锁定定义版本、材料引用、尺寸、制造参数与来源；不修改已发布型号。</p>
      </div>
      <section className="grid gap-3 rounded-lg border border-line p-3">
        <div><h4 className="text-sm font-semibold">注册可复用组件定义</h4><p className="mt-1 text-xs text-ink-2">组件定义有独立语义版本；注册后不可覆盖。请填写真实来源，未核验的数据保持未核验状态。</p></div>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          <label className="grid gap-1 text-xs text-ink-2"><span>组件名称</span><Input value={newComponentName} onChange={event => setNewComponentName(event.target.value)} placeholder="例如：交联聚乙烯绝缘层" /></label>
          <label className="grid gap-1 text-xs text-ink-2"><span>组件 ID</span><Input value={newComponentId} onChange={event => setNewComponentId(event.target.value)} /></label>
          <label className="grid gap-1 text-xs text-ink-2"><span>语义版本</span><Input value={newComponentVersion} onChange={event => setNewComponentVersion(event.target.value)} /></label>
          <label className="grid gap-1 text-xs text-ink-2"><span>组件角色</span><Select value={newComponentRole} onValueChange={value => {
            const role = value ?? 'insulation';
            setNewComponentRole(role);
            setNewComponentCapability(role === 'conductor' ? 'solid_round' : role === 'metallic_screen' || role === 'armour' ? 'helical_wire'
              : role === 'filler' ? 'profile_offset' : role === 'binder' || role === 'tape' ? 'helical_tape'
                : role === 'water_blocking' ? 'not_implemented' : 'concentric_layer');
            setNewComponentManufacturing(role === 'conductor' ? '{\n  "form": "solid_round"\n}'
              : role === 'metallic_screen' || role === 'armour' ? '{\n  "form": "wires"\n}'
                : role === 'binder' || role === 'tape' ? '{\n  "form": "tape",\n  "tape_application": "single_gap"\n}'
                  : role === 'filler' || role === 'water_blocking' ? '{}' : '{\n  "form": "smooth"\n}');
            setNewComponentDimensions('{}');
          }}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{(catalogQuery.data?.roles ?? []).filter((item, index, all) => all.findIndex(other => other.semantic_role === item.semantic_role) === index).map(item => <SelectItem key={item.semantic_role} value={item.semantic_role}>{ROLE_NAMES[item.semantic_role] ?? item.semantic_role}</SelectItem>)}</SelectContent></Select></label>
          <label className="grid gap-1 text-xs text-ink-2"><span>几何能力</span><Select value={newComponentCapability} onValueChange={value => {
            const capability = value ?? 'not_implemented';
            setNewComponentCapability(capability);
            const role = newComponentRole;
            const form = capability === 'solid_round' ? 'solid_round'
              : capability === 'explicit_profile' ? 'sectoral'
                : capability === 'helical_wire' ? (role === 'conductor' ? 'stranded_round' : 'wires')
                  : capability === 'helical_tape' ? 'tape' : capability === 'two_tape' ? 'tape'
                    : capability === 'corrugated_shell' ? 'corrugated'
                      : capability === 'concentric_layer' ? 'smooth' : '';
            const application = capability === 'two_tape' ? 'two_tape_gap' : capability === 'helical_tape' ? 'single_gap' : '';
            setNewComponentManufacturing(form ? JSON.stringify({ form, ...(application ? { tape_application: application } : {}) }, null, 2) : '{}');
          }}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{['solid_round','concentric_layer','profile_offset','helical_wire','helical_tape','two_tape','explicit_profile','corrugated_shell','not_implemented'].map(value => <SelectItem key={value} value={value}>{capabilityNames[value] ?? value}</SelectItem>)}</SelectContent></Select></label>
          <label className="grid gap-1 text-xs text-ink-2"><span>材料引用</span><Select value={newComponentMaterial} onValueChange={value => setNewComponentMaterial(value ?? '')}><SelectTrigger className="w-full"><SelectValue placeholder="选择已登记材料" /></SelectTrigger><SelectContent>{view.entry.payload.materials.map(material => <SelectItem key={material.id} value={material.id}>{material.label} · {material.id}</SelectItem>)}</SelectContent></Select></label>
        </div>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          <label className="grid gap-1 text-xs text-ink-2"><span>来源类型</span><Select value={newComponentSourceKind} onValueChange={value => setNewComponentSourceKind(value ?? 'engineer')}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{[['manufacturer','制造商资料'],['standard','标准'],['drawing','工程图纸'],['measurement','实测'],['engineer','工程师录入'],['internal','内部模板']].map(([value,label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select></label>
          <label className="grid gap-1 text-xs text-ink-2"><span>核验状态</span><Select value={newComponentVerification} onValueChange={value => setNewComponentVerification(value ?? 'unverified')}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{[['unverified','未核验'],['manufacturer_data','制造商数据'],['standard_reference','标准依据'],['engineer_verified','工程师核验']].map(([value,label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select></label>
          <label className="grid gap-1 text-xs text-ink-2"><span>文件修订</span><Input value={newComponentDocumentRevision} onChange={event => setNewComponentDocumentRevision(event.target.value)} placeholder="例如 Rev.B" /></label>
          <label className="grid gap-1 text-xs text-ink-2"><span>页码 / 条款</span><Input value={newComponentClause} onChange={event => setNewComponentClause(event.target.value)} placeholder="例如 4.2 / 第 8 页" /></label>
        </div>
        <label className="grid gap-1 text-xs text-ink-2"><span>来源文件 / 标准条款 / 图纸编号</span><Input value={newComponentSource} placeholder="填写可追溯的文件或记录" onChange={event => setNewComponentSource(event.target.value)} /></label>
        {newComponentCapability === 'corrugated_shell' && <p className="text-xs text-ink-2">波纹护套必须填写 thickness、corrugation_depth、corrugation_pitch，单位均为 m；深度是峰谷径向差，不含壁厚，且不得超过节距的一半。二维断面显示波峰位置，轴向波纹由三维 BRep 表达。</p>}
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          <label className="grid gap-1 text-xs text-ink-2"><span>尺寸（SI 单位 JSON）</span><Textarea rows={4} value={newComponentDimensions} onChange={event => setNewComponentDimensions(event.target.value)} /></label>
          <label className="grid gap-1 text-xs text-ink-2"><span>制造参数 JSON</span><Textarea rows={4} value={newComponentManufacturing} onChange={event => setNewComponentManufacturing(event.target.value)} /></label>
        </div>
        {registerMutation.error && <Alert variant="destructive"><AlertTitle>组件定义注册失败</AlertTitle><AlertDescription>{errorText(registerMutation.error)}</AlertDescription></Alert>}
        <div className="flex justify-end"><Button size="sm" onClick={() => registerMutation.mutate()} disabled={registerMutation.isPending || !newComponentName.trim() || !newComponentMaterial || !newComponentSource.trim()}>{registerMutation.isPending ? '正在注册…' : '注册新组件版本'}</Button></div>
      </section>
      {!assembly && <Button size="sm" onClick={() => importMutation.mutate()} disabled={importMutation.isPending}>
        {importMutation.isPending ? '正在建立快照…' : '从当前型号建立组件快照'}
      </Button>}
    </div>
    {importError && <Alert variant="destructive"><AlertTitle>组件快照建立失败</AlertTitle><AlertDescription>{importError}</AlertDescription></Alert>}
    {!assembly ? <div className="rounded-lg border border-dashed border-line p-5 text-center">
      <p className="text-sm font-medium">此型号版本尚无组件快照</p>
      <p className="mt-1 text-xs text-ink-2">建立后会将现有导体、各绝缘/屏蔽层、公共层和材料映射为不可变组件实例，并保留原始型号内容摘要。</p>
    </div> : <>
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-md border border-line p-2"><div className="text-lg font-semibold tabular-nums">{assembly.instances.length}</div><div className="text-xs text-ink-2">组件实例</div></div>
        <div className="rounded-md border border-line p-2"><div className="text-lg font-semibold tabular-nums">{definitions.length}</div><div className="text-xs text-ink-2">已注册定义</div></div>
        <div className="rounded-md border border-line p-2"><div className="text-lg font-semibold tabular-nums">r{assembly.revision}</div><div className="text-xs text-ink-2">装配修订</div></div>
      </div>
      {unsupported.length > 0 && <Alert variant="destructive">
        <AlertTitle>部分结构尚无真实 CAD 几何</AlertTitle>
        <AlertDescription>{unsupported.map(item => ROLE_NAMES[item.semantic_role] ?? item.semantic_role).join('、')} 已保留为语义组件，但 CAD 生成会拒绝这些结构，不会用圆筒或包络冒充实体。</AlertDescription>
      </Alert>}
      <div className="flex items-center justify-between gap-2"><h4 className="text-sm font-semibold">装配结构树</h4><Badge variant="secondary">{assembly.construction}</Badge></div>
      <div className="divide-y divide-line rounded-lg border border-line">
        {assembly.instances.map(instance => {
          const definition = definitionByKey.get(instance.component_id + '@' + instance.component_version);
          const material = view.entry.payload.materials.find(item => item.id === instance.material_ref);
          const active = selectedInstance === instance.instance_id;
          return <Button key={instance.instance_id} type="button" variant="ghost" aria-pressed={active} onClick={() => { setSelectedInstance(instance.instance_id); setIsolated(false); }}
            className="h-auto w-full flex-col items-stretch gap-1 whitespace-normal rounded-none px-3 py-2 text-left">
            <span className="flex min-w-0 items-center justify-between gap-2">
              <span className="truncate text-sm font-medium">{instance.target === 'core' ? instance.core_id + ' · ' : '公共层 · '}{ROLE_NAMES[instance.semantic_role] ?? instance.semantic_role}</span>
              <Badge variant="outline">v{instance.component_version}</Badge>
            </span>
            <span className="text-xs text-ink-2">{material?.label ?? instance.material_ref} · {definition ? capabilityNames[definition.geometry_capability] : '定义未找到'}</span>
            <span className="text-xs text-ink-2">核验：{definition?.verification ?? '定义未找到'} · 来源：{definition?.source.reference ?? '来源未登记'}{definition?.source.document_revision ? ' · ' + definition.source.document_revision : ''}{definition?.source.page_or_clause ? ' · ' + definition.source.page_or_clause : ''}</span>
            {dimensionsText(instance) && <span className="text-xs text-ink-2">{dimensionsText(instance)}</span>}
            {manufacturingText(instance) && <span className="text-xs text-ink-2">{manufacturingText(instance)}</span>}
            {definition?.notes?.length ? <span className="text-xs text-warning">{definition.notes.join('；')}</span> : null}
          </Button>;
        })}
      </div>
      {selected && <section className="grid gap-3 rounded-lg border border-line p-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><h4 className="text-sm font-semibold">组件参数编辑</h4><p className="mt-1 text-xs text-ink-2">保存会生成新的装配修订，不改写型号原版本。尺寸输入单位为 mm；标称截面积为 mm²。</p></div>
          <Badge variant="outline">实例 {selected.instance_id}</Badge></div>
        <label className="grid max-w-md gap-1 text-xs text-ink-2"><span>组件定义版本</span>
          <Select value={draftComponentKey} onValueChange={value => {
            const key = value ?? '';
            setDraftComponentKey(key);
            const definition = compatibleDefinitions.find(item => item.component_id + '@' + item.version === key);
            if (!definition) return;
            setDraftMaterialRef(definition.material_ref);
            const sameDefinition = key === selected.component_id + '@' + selected.component_version;
            const dimensions = sameDefinition ? selected.dimensions_m : { ...selected.dimensions_m, ...definition.dimensions_m };
            setDraftDimensions(Object.fromEntries(Object.entries(dimensions).map(([name, number]) => [name, String(number * dimensionScale(name))])));
            const manufacturing = sameDefinition ? selected.manufacturing : { ...selected.manufacturing, ...definition.manufacturing };
            setDraftManufacturing(Object.fromEntries(Object.entries(manufacturing).filter(([name]) => editableManufacturing.has(name))
              .map(([name, value]) => [name, String(value)])));
            setDraftLayDirection(typeof manufacturing.lay_direction === 'string' ? manufacturing.lay_direction : '');
          }}>
            <SelectTrigger className="w-full"><SelectValue placeholder="选择组件定义" /></SelectTrigger>
            <SelectContent>{compatibleDefinitions.map(item => <SelectItem key={item.component_id + '@' + item.version} value={item.component_id + '@' + item.version}>{item.name} · {item.component_id}@{item.version}</SelectItem>)}</SelectContent>
          </Select>
        </label>
        <label className="grid max-w-md gap-1 text-xs text-ink-2"><span>材料引用</span>
          <Select value={draftMaterialRef} onValueChange={value => setDraftMaterialRef(value ?? '')}>
            <SelectTrigger className="w-full"><SelectValue placeholder="选择材料" /></SelectTrigger>
            <SelectContent>{view.entry.payload.materials.map(material => <SelectItem key={material.id} value={material.id}>{material.label} · {material.id}</SelectItem>)}</SelectContent>
          </Select>
        </label>
        {selected.manufacturing.lay_direction !== undefined && <label className="grid max-w-md gap-1 text-xs text-ink-2"><span>绞合方向</span>
          <Select value={draftLayDirection} onValueChange={value => setDraftLayDirection(value ?? '')}>
            <SelectTrigger className="w-full"><SelectValue placeholder="选择方向" /></SelectTrigger>
            <SelectContent><SelectItem value="right">右向</SelectItem><SelectItem value="left">左向</SelectItem></SelectContent>
          </Select>
        </label>}
        {Object.keys(draftDimensions).length > 0 && <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {Object.entries(draftDimensions).map(([key, value]) => <label key={key} className="grid gap-1 text-xs text-ink-2">
            <span>{dimensionNames[key] ?? key} · {key === 'nominal_area' ? 'mm²' : 'mm'}</span>
            <Input type="number" step="any" value={value} onChange={event => setDraftDimensions(current => ({ ...current, [key]: event.target.value }))} />
          </label>)}
        </div>}
        {Object.keys(draftManufacturing).length > 0 && <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {Object.entries(draftManufacturing).map(([key, value]) => <label key={key} className="grid gap-1 text-xs text-ink-2">
            <span>{key} · {key === 'overlap' || key === 'minimum_overlap' ? '比例' : key === 'tape_gap' ? 'm' : key === 'lay_factor' ? '系数' : key === 'sector_angle_deg' || key === 'sector_rotation_deg' ? '°' : '制造参数'}</span>
            {key === 'insulated_wires' ? <div className="flex h-9 items-center gap-2"><Checkbox checked={value === 'true'} onCheckedChange={checked => setDraftManufacturing(current => ({ ...current, [key]: checked ? 'true' : 'false' }))} /><span>{value === 'true' ? '是' : '否'}</span></div>
              : <Input type="number" step="any" value={value} onChange={event => setDraftManufacturing(current => ({ ...current, [key]: event.target.value }))} />}
          </label>)}
        </div>}
        {updateError && <Alert variant="destructive"><AlertTitle>组件修订保存失败</AlertTitle><AlertDescription>{updateError}</AlertDescription></Alert>}
      {publishMutation.error && <Alert variant="destructive"><AlertTitle>发布型号新版本失败</AlertTitle><AlertDescription>{errorText(publishMutation.error)}</AlertDescription></Alert>}
        <div className="flex justify-end"><Button size="sm" onClick={() => updateMutation.mutate()} disabled={updateMutation.isPending || !draftChanged}>
          {updateMutation.isPending ? '正在保存新修订…' : '保存为新组件修订'}
        </Button></div>
      </section>}
      {assembly.revision > 1 && <section className="grid gap-2 rounded-lg border border-line p-3">
        <h4 className="text-sm font-semibold">发布为型号新版本</h4>
        <p className="text-xs text-ink-2">将当前不可变组件装配完整写入新的型号草稿版本：材料、逐芯 SI 尺寸及制造参数一并保存；原版本与其计算结果保持不变。</p>
        <Input value={publishNote} onChange={event => setPublishNote(event.target.value)} placeholder="填写本次修改原因" />
        <div className="flex justify-end"><Button size="sm" onClick={() => publishMutation.mutate()} disabled={publishMutation.isPending || !publishNote.trim()}>
          {publishMutation.isPending ? '正在验证并发布…' : '验证并创建型号新版本'}
        </Button></div>
      </section>}
      <Collapsible className="rounded-md border border-line p-2 text-xs">
        <CollapsibleTrigger render={<Button variant="ghost" size="xs" />}>来源与不可变摘要</CollapsibleTrigger>
        <CollapsibleContent className="px-2">
          <p className="mt-2 break-words text-ink-2">{assembly.source_reference}</p>
          <p className="mt-1 break-all font-mono text-xs text-ink-3">{assembly.source_content_sha256}</p>
          <p className="mt-1 break-all font-mono text-xs text-ink-3">Assembly SHA-256 · {assembly.assembly_sha256}</p>
        </CollapsibleContent>
      </Collapsible>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => geometryMutation.mutate(false)} disabled={geometryMutation.isPending || unsupported.length > 0 || catalogQuery.isLoading}>
          {geometryMutation.isPending ? '正在生成 CAD…' : geometry ? '读取/生成 CAD' : '生成组件 CAD'}
        </Button>
        <Button size="sm" variant="outline" onClick={() => geometryMutation.mutate(true)} disabled={geometryMutation.isPending || unsupported.length > 0 || catalogQuery.isLoading}>重新生成</Button>
        <Button size="sm" variant="outline" onClick={() => dxf.text && download(dxf.text, fileBase + '_section.dxf', 'application/dxf')} disabled={!dxf.text} title={dxf.error ?? '导出毫米单位 DXF 断面边界'}>导出 DXF</Button>
        <Button size="sm" variant="outline" onClick={() => geometry && download(geometry.model.step_text, fileBase + '.step', 'model/step')} disabled={!geometry}>导出 STEP</Button>
      </div>
      {dxf.error && <p className="text-xs text-ink-2">DXF 限制：{dxf.error}</p>}
      {geometryError && <Alert variant="destructive"><AlertTitle>CAD 生成失败</AlertTitle><AlertDescription>{geometryError}</AlertDescription></Alert>}
            <section className="grid gap-2 rounded-lg border border-line p-3">
        <div className="flex items-center justify-between gap-2"><h4 className="text-sm font-semibold">组件修订二维断面</h4><Badge variant="outline">r{assembly.revision}</Badge></div>
        {section.shape ? <div className="h-64 overflow-hidden rounded-md border border-line bg-canvas">
          <CanvasFrame className="h-full min-h-0" status={<><span>{view.spec.key} · 装配修订 r{assembly.revision}</span><span>单位 mm · 圆形/扇形轮廓按实际声明尺寸绘制</span></>}>
            <div className="absolute inset-6"><SectionFigure shape={section.shape} label={view.spec.key + ' 组件修订 r' + assembly.revision}
              role={selected?.semantic_role ?? null} coreIds={selected?.target === 'core' ? [selected.core_id as string] : undefined} /></div>
          </CanvasFrame>
        </div> : <p className="text-xs text-ink-2">无法绘制此组件修订的二维断面：{section.error}</p>}
      </section>
      {geometry && <>
        <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold">组件关联三维实体</h4>
          <div className="flex items-center gap-1"><Button size="sm" variant="ghost" onClick={() => setCutaway(value => !value)}>{cutaway ? '关闭剖切' : '开启剖切'}</Button>
            <Button size="sm" variant="ghost" disabled={!selectedLayer} onClick={() => setIsolated(value => !value)}>{isolated ? '恢复全部' : '隔离选中'}</Button></div>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {geometry.model.layers.map(layer => <label key={layer.entity} className="flex min-w-0 items-center gap-2 rounded-md border border-line px-2 py-2 text-xs">
            <Checkbox checked={!hiddenEntities.includes(layer.entity)} onCheckedChange={checked => {
              setHiddenEntities(current => checked ? current.filter(id => id !== layer.entity) : [...current, layer.entity]);
              setIsolated(false);
            }} />
            <span className="min-w-0 flex-1 truncate">{layer.label ?? layer.role}</span>
            <span className="shrink-0 text-ink-2">{view.entry.payload.materials.find(item => item.id === layer.material)?.label ?? layer.material}</span>
          </label>)}
        </div>
        <div className="relative h-72 overflow-hidden rounded-lg border border-line bg-canvas">
          <CadViewport className="absolute inset-0" data={geometry} navigation cutaway={cutaway} hiddenEntities={hiddenEntities}
            selected={selected?.semantic_role ?? ''} isolatedEntity={isolated ? selectedLayer?.entity : undefined} />
        </div>
        {hiddenEntities.length > 0 && <div className="flex justify-end"><Button size="xs" variant="ghost" onClick={() => setHiddenEntities([])}>显示全部结构层</Button></div>}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-2">
          <span>{geometry.model.layers.length} 个 BRep 实体层 · 插件 {geometry.method.plugin_version} · 方法 {geometry.method.method_version}</span>
          <span>STEP 与显示网格来自同一 CAD 工件</span>
        </div>
      </>}
    </>}
  </div>;
}
