import { useId } from 'react';
import { sectionShape } from '@shared/geometry';
import type { AirRatingRecord } from '@shared/rating-print-report';
import type { DomainDocument } from '@shared/types';
import { Badge } from '@/components/ui/badge';
import { CableGlyph } from '@/canvas/cable-glyph';

const view = (record: AirRatingRecord) => {
  // Older saved records may only have the circuit's bonding fields. Do not infer a layout.
  const document = record.document as Partial<DomainDocument>;
  if (document?.sections?.[0]?.kind !== 'air' || document.cable_types?.[0]?.construction !== 'single_core'
      || !document.materials || document.sections[0].placements?.length !== 3) return null;
  try {
    const { shape, cables } = sectionShape(document as DomainDocument);
    if (!(shape.radius > 0) || !Number.isFinite(shape.radius) ||
        cables.some(cable => !Number.isFinite(cable.x) || !Number.isFinite(cable.z))) return null;
    return { shape, cables };
  } catch {
    return null;
  }
};

export function AirBoundarySection({ record }: { record: AirRatingRecord }) {
  const nameId = useId();
  const drawn = view(record);
  if (!drawn) return <p className="rounded-lg border border-line px-3 py-2 text-sm text-ink-2">此记录没有完整的空气敷设断面数据；不使用当前型号替代。</p>;
  const { shape, cables } = drawn;
  const rating = record.result.rating;
  // Use relative coordinates. The bridge reuses a trefoil generator; its legacy depth and
  // section label are not physical air geometry. No wall position or support shape is invented.
  const centreX = (Math.min(...cables.map(cable => cable.x)) + Math.max(...cables.map(cable => cable.x))) / 2;
  const centreZ = (Math.min(...cables.map(cable => cable.z)) + Math.max(...cables.map(cable => cable.z))) / 2;
  const scale = 33 / shape.radius;
  const placed = cables.map(cable => ({
    ...cable, sx: 169 + (cable.x - centreX) * scale, sy: 101 - (cable.z - centreZ) * scale,
  }));
  const left = Math.min(...placed.map(cable => cable.sx)) - 33;
  const right = Math.max(...placed.map(cable => cable.sx)) + 33;
  const format = (temp: number) => Number.isFinite(temp) ? `${temp.toFixed(1)} °C` : '未保存';
  const metrics = [
    { key: 'ambient', label: '环境空气 · 输入', value: rating.ambient_temperature_c, marker: 'bg-activity-blue-strong' },
    { key: 'surface', label: '外表面 · 额定解', value: rating.surface_temperature_c, marker: 'bg-attention' },
    { key: 'sheath', label: '金属护套 · 额定解', value: rating.sheath_temperature_c, marker: 'bg-copper' },
    { key: 'limit', label: '导体温限 · 额定边界', value: rating.conductor_limit_c, marker: 'bg-error' },
  ];
  return <figure className="m-0 overflow-hidden rounded-xl border border-line" aria-labelledby={nameId}>
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-subtle/40 px-4 py-3">
      <h3 id={nameId} className="m-0 text-sm font-semibold">敷设断面与额定温度</h3>
      <Badge variant="outline">{record.parameters.direct_solar ? '直接日照' : '遮阳 / 无直接日照'}</Badge>
    </div>
    <div className="grid gap-3 px-4 py-3 sm:grid-cols-2">
      <svg viewBox="0 0 338 204" className="mx-auto w-full max-w-96" role="img" aria-label="按保存坐标绘制的三根相切单芯电缆品字形断面">
        {placed.map(cable => <g key={cable.id} data-air-phase={cable.phase}>
          <CableGlyph shape={shape} x={cable.sx} y={cable.sy} scale={scale} />
          <text x={cable.sx} y={cable.sy + 4} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--text)">{cable.phase}</text>
        </g>)}
        <path d={`M${left} 173 V182 H${right} V173`} fill="none" stroke="var(--text-secondary)" strokeWidth="1" />
        <text x="169" y="199" textAnchor="middle" fontSize="12" fill="var(--text-secondary)">三根单芯 · 接触品字形</text>
      </svg>
      <dl className="m-0 grid grid-cols-2 content-center gap-2 sm:grid-cols-1">
        {metrics.map(item => <div key={item.key} className="rounded-md border border-line px-2 py-1">
          <dt className="flex items-center gap-2 text-xs text-ink-2"><span aria-hidden className={`size-2 shrink-0 rounded-full ${item.marker}`} />{item.label}</dt>
          <dd className="m-0 pl-4 text-sm font-semibold tabular-nums" data-air-temperature={item.key}>{format(item.value)}</dd>
        </div>)}
      </dl>
    </div>
    <figcaption className="border-t border-line px-4 py-2 text-xs leading-relaxed text-ink-2">
      额定解对应本工况允许电流 {rating.ampacity_a.toFixed(1)} A。{record.parameters.direct_solar && Number.isFinite(record.parameters.solar_irradiance_w_m2)
        ? `保存辐照度 ${record.parameters.solar_irradiance_w_m2} W/m²。` : ''}
      断面按保存的相对坐标及名义层尺寸绘制；层色区分材料，不表示插值温度。空气域无空间场输出。
    </figcaption>
  </figure>;
}
