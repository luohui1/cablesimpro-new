import { useState } from 'react';
import { compact } from '@shared/format';
import { cableShape, fit, type Bounds, type CableShape } from '@shared/geometry';
import type { Enclosure, Region, RunRecord } from '@shared/types';
import { CableGlyph } from '@/canvas/cable-glyph';
import { gridStep } from '@/canvas/camera';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

type Drawing = {
  bounds: Bounds;
  cables: { id: string; x: number; z: number; shape: CableShape }[];
  ducts: (Enclosure & { inner_diameter: number; outer_diameter: number })[];
  backfill: Region | null;
  label: string;
  ground: boolean;
  depth?: number;
  spacing?: number | null;
  body?: { diameter: number; mixed: boolean };
};

const width = 300;
const height = 208;
const positive = (value: number | undefined): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
const union = (a: Bounds, b: Bounds): Bounds => ({
  left: Math.min(a.left, b.left), right: Math.max(a.right, b.right),
  top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom),
});

function drawing(run: RunRecord): { data: Drawing; error?: never } | { data?: never; error: string } {
  const doc = run.document;
  if (!doc || !doc.sections.length) return { error: '此运行未保存截面文档' };
  if (doc.sections.length !== 1) return { error: '多个敷设区段暂无一一对齐方式' };
  const section = doc.sections[0];
  if (!section.placements.length) return { error: '此运行未保存电缆位置' };
  const owners = new Map(doc.circuits.flatMap(circuit => circuit.cables.map(cable => [cable.id, circuit.cable_type] as const)));
  const shapes = new Map<string, CableShape>();
  const bounds: Bounds = { left: Infinity, right: -Infinity, top: 0, bottom: 0 };
  const include = (x: number, z: number, rx: number, rz: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !positive(rx) || !positive(rz)) throw new Error('坐标或尺寸缺失');
    bounds.left = Math.min(bounds.left, x - rx);
    bounds.right = Math.max(bounds.right, x + rx);
    bounds.top = Math.max(bounds.top, z + rz);
    bounds.bottom = Math.min(bounds.bottom, z - rz);
  };
  try {
    const cables = section.placements.map(placement => {
      const owner = owners.get(placement.cable);
      const type = doc.cable_types.find(cable => cable.id === owner);
      if (!type) throw new Error('电缆型号引用缺失');
      let shape = shapes.get(type.id);
      if (!shape) {
        shape = cableShape(type, doc.materials);
        shapes.set(type.id, shape);
      }
      include(placement.x, placement.z, shape.radius, shape.radius);
      return { id: placement.cable, x: placement.x, z: placement.z, shape };
    });
    const ducts = (section.enclosures ?? []).map(duct => {
      const { inner_diameter, outer_diameter } = duct;
      if (duct.type !== 'duct' || !positive(inner_diameter) || !positive(outer_diameter) || inner_diameter >= outer_diameter) throw new Error('排管缺少有效内外径或类型不支持');
      include(duct.x, duct.z, outer_diameter / 2, outer_diameter / 2);
      return { ...duct, inner_diameter, outer_diameter };
    });
    const backfill = section.backfill ?? null;
    if (backfill) include(backfill.x, backfill.z, backfill.width / 2, backfill.height / 2);
    return { data: { bounds, cables, ducts, backfill, ground: section.kind === 'ground', label: section.label,
      depth: section.layout_template?.depth, spacing: section.layout_template?.spacing } };
  } catch (error) {
    return { error: error instanceof Error ? error.message : '不能读取已保存的几何' };
  }
}

function cableBody(run: RunRecord): ReturnType<typeof drawing> {
  const input = run.inputs?.cable;
  if (!input?.payload?.cable_type) return { error: '此运行未保存主电缆结构' };
  try {
    // The saved project input identifies the main cable even when a document has multiple circuit types.
    // It is not an arbitrary cable selected from the placement list.
    const cable = input.payload.cable_type;
    const shape = cableShape(cable, input.payload.materials);
    const r = shape.radius;
    if (!positive(r)) return { error: '主电缆外径缺失' };
    const mixed = new Set(run.document?.circuits.map(circuit => circuit.cable_type)).size > 1;
    return { data: { bounds: { left: -r, right: r, top: r, bottom: -r }, label: input.name, ground: false,
      cables: [{ id: cable.id, x: 0, z: 0, shape }], ducts: [], backfill: null, body: { diameter: r * 2, mixed } } };
  } catch (error) {
    return { error: error instanceof Error ? error.message : '不能读取已保存的主电缆结构' };
  }
}

function bodyView(bounds: Bounds) {
  const scale = (height - 68) / (bounds.top - bounds.bottom);
  return { scale, x: (x: number) => width / 2 + x * scale, y: (z: number) => 82 - z * scale };
}

export function ComparisonSection({ baseline, candidate }: { baseline: RunRecord; candidate: RunRecord }) {
  const [mode, setMode] = useState<'installation' | 'cable'>('installation');
  const body = mode === 'cable';
  const a = body ? cableBody(baseline) : drawing(baseline);
  const b = body ? cableBody(candidate) : drawing(candidate);
  const bounds = a.data && b.data ? union(a.data.bounds, b.data.bounds) : a.data?.bounds ?? b.data?.bounds;
  const view = bounds ? body ? bodyView(bounds) : fit(bounds, width, height, { left: 14, right: 14, top: 26, bottom: 37 }) : undefined;
  return <section aria-label="并排截面对比" className="flex min-w-0 flex-col gap-2">
    <ToggleGroup aria-label="截面范围" size="sm" variant="outline" value={[mode]}
      onValueChange={value => setMode(value[0] === 'cable' ? 'cable' : value[0] === 'installation' ? 'installation' : mode)}>
      <ToggleGroupItem value="installation">敷设断面</ToggleGroupItem>
      <ToggleGroupItem value="cable">电缆本体</ToggleGroupItem>
    </ToggleGroup>
    <div className="grid min-w-0 grid-cols-2 gap-2">
      {([{ saved: a, run: baseline, side: '基准' }, { saved: b, run: candidate, side: '对比' }]).map(({ saved, run, side }) =>
        <figure key={side} className="m-0 min-w-0 overflow-hidden rounded-card border border-line">
          <figcaption className="flex flex-wrap items-baseline justify-between gap-1 px-3 py-2">
            <span className="text-sm font-medium text-ink">{side} · 运行 #{run.sequence}</span>
            {saved.data && <span className="text-xs text-ink-2">{saved.data.label}</span>}
          </figcaption>
          {saved.data && view ? <DrawingSvg data={saved.data} view={view} label={`${side}运行 ${run.sequence} 已保存${body ? '主电缆' : '敷设'}截面`} />
            : <p className="m-0 flex min-h-36 items-center px-3 text-sm text-ink-2">截面不可用：{saved.error}</p>}
          {saved.data?.body && <p className="m-0 px-3 py-2 text-xs text-ink-2 tabular-nums">
            外径 {compact(saved.data.body.diameter * 1000)} mm{saved.data.body.mixed && ' · 仅已保存主电缆，不代表其他回路'}
          </p>}
          {saved.data && !saved.data.body && <p className="m-0 px-3 py-2 text-xs text-ink-2 tabular-nums">
            {saved.data.cables.length} 根电缆
            {saved.data.ducts.length > 0 && ` · ${saved.data.ducts.length} 根管`}
            {positive(saved.data.depth) && ` · 模板埋深 ${compact(saved.data.depth)} m`}
            {positive(saved.data.spacing ?? undefined) && ` · 模板间距 ${compact(saved.data.spacing)} m`}
          </p>}
        </figure>)}
    </div>
    {view && <p className="m-0 text-xs text-ink-2">{a.data && b.data ? body ? '两图同一尺寸比例。' : '两图同一比例、同一坐标基准。' : '仅显示有保存记录的一侧。'}{body ? '显示已保存的主电缆结构，不是温度场。' : '虚线框为回填或包封，不是温度场。'}</p>}
  </section>;
}

export function SavedRunSection({ record }: { record: RunRecord }) {
  const [mode, setMode] = useState<'installation' | 'cable'>('installation');
  const body = mode === 'cable';
  const saved = body ? cableBody(record) : drawing(record);
  const data = saved.data;
  const view = data ? body ? bodyView(data.bounds) : fit(data.bounds, width, height, { left: 14, right: 14, top: 26, bottom: 37 }) : null;
  return <section aria-label="保存的运行断面" className="mx-auto flex w-full max-w-2xl flex-col gap-3">
    <ToggleGroup aria-label="截面范围" size="sm" variant="outline" value={[mode]}
      onValueChange={values => {
        if (values[0] === 'installation' || values[0] === 'cable') setMode(values[0]);
      }}>
      <ToggleGroupItem value="installation">敷设断面</ToggleGroupItem>
      <ToggleGroupItem value="cable">电缆本体</ToggleGroupItem>
    </ToggleGroup>
    {view && data ? <figure className="m-0 overflow-hidden rounded-card border border-line">
      <figcaption className="px-3 py-2 text-xs text-ink-2">{data.label}</figcaption>
      <DrawingSvg data={data} view={view} label={body ? '已保存主电缆截面' : '已保存敷设截面'} />
      <p className="m-0 px-3 py-2 text-xs text-ink-2">{body ? '主电缆结构' : '几何与比例取自该次记录'}，不表示温度场。</p>
    </figure> : <p className="m-0 px-3 py-2 text-sm text-ink-2">截面不可用：{saved.error}</p>}
  </section>;
}

function DrawingSvg({ data, view, label }: { data: Drawing; view: ReturnType<typeof fit>; label: string }) {
  const ground = view.y(0);
  const step = gridStep(view.scale, 45);
  const shownWidth = step * view.scale;
  return <svg role="img" aria-label={label} viewBox={`0 0 ${width} ${height}`} className="block w-full border-y border-line bg-surface text-ink-2" data-scale={view.scale}>
    {data.ground && <g>
      <rect x={0} y={ground} width={width} height={height - ground} className="fill-subtle" />
      <line x1={0} x2={width} y1={ground} y2={ground} stroke="currentColor" />
      <text x={12} y={ground - 7} fill="currentColor" fontSize={11}>地表 0 m</text>
    </g>}
    {data.backfill && <rect x={view.x(data.backfill.x - data.backfill.width / 2)} y={view.y(data.backfill.z + data.backfill.height / 2)}
      width={data.backfill.width * view.scale} height={data.backfill.height * view.scale}
      className="fill-surface/60" stroke="currentColor" strokeDasharray="4 3"><title>回填／包封</title></rect>}
    {data.ducts.map(duct => <g key={duct.id}>
      <circle cx={view.x(duct.x)} cy={view.y(duct.z)} r={duct.outer_diameter * view.scale / 2} fill="var(--material-metal)" stroke="currentColor" />
      <circle cx={view.x(duct.x)} cy={view.y(duct.z)} r={duct.inner_diameter * view.scale / 2} className="fill-surface" />
    </g>)}
    {data.cables.map(cable => <CableGlyph key={cable.id} shape={cable.shape} x={view.x(cable.x)} y={view.y(cable.z)} scale={view.scale} />)}
    {data.body && (() => {
      const left = view.x(-data.body.diameter / 2);
      const right = view.x(data.body.diameter / 2);
      const y = height - 38;
      return <g stroke="currentColor">
        <path d={`M${left} ${y - 4}v8 M${left} ${y}H${right} M${right} ${y - 4}v8`} fill="none" />
        <text x={width / 2} y={y + 15} textAnchor="middle" fill="currentColor" stroke="none" fontSize={11}>Ø {compact(data.body.diameter * 1000)} mm</text>
      </g>;
    })()}
    {!data.body && <g transform={`translate(12 ${height - 15})`} stroke="currentColor">
      <path d={`M0 -4V4 M0 0H${shownWidth} M${shownWidth} -4V4`} fill="none" />
      <text x={shownWidth + 7} y={4} fontSize={11} fill="currentColor" stroke="none">{compact(step)} m</text>
    </g>}
  </svg>;
}
