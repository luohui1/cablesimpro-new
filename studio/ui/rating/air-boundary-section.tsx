import { useId } from 'react';
import { sectionShape } from '@shared/geometry';
import type { AirRatingRecord } from '@shared/rating-print-report';
import type { DomainDocument } from '@shared/types';
import { Badge } from '@/components/ui/badge';
import { CableGlyph } from '@/canvas/cable-glyph';

const boundary = (record: AirRatingRecord) => {
  // Older records may only carry bonding information. Never substitute current model geometry.
  const document = record.document as Partial<DomainDocument>;
  if (document?.sections?.[0]?.kind !== 'air' || document.cable_types?.[0]?.construction !== 'single_core'
      || !document.materials || document.sections[0].placements?.length !== 3) return null;
  try {
    const { shape, cables } = sectionShape(document as DomainDocument);
    if (!(shape.radius > 0) || !Number.isFinite(shape.radius)
        || cables.some(cable => !Number.isFinite(cable.x) || !Number.isFinite(cable.z))) return null;
    return { shape, cables };
  } catch {
    return null;
  }
};

export function AirBoundarySection({ record }: { record: AirRatingRecord }) {
  const title = useId();
  const grid = useId();
  const hatch = useId();
  const solarArrow = useId();
  const drawn = boundary(record);
  if (!drawn) return <p className="rounded-lg border border-line px-3 py-2 text-sm text-ink-2">此记录没有完整的空气敷设断面数据；不使用当前型号替代。</p>;

  const { shape, cables } = drawn;
  const rating = record.result.rating;
  const direct = record.parameters.direct_solar;
  const wallGap = record.parameters.wall_clearance_m;
  const hasWall = Number.isFinite(wallGap) && wallGap > 0;
  const solar = record.parameters.solar_irradiance_w_m2;
  const format = (value: number) => Number.isFinite(value) ? `${value.toFixed(1)} °C` : '未保存';
  // Only the recorded relative cable coordinates have equal x/z scale. The bridge's inherited
  // underground label and depth do not apply to air. Obstacles and direction cues are sketches.
  const xmin = Math.min(...cables.map(cable => cable.x - shape.radius));
  const xmax = Math.max(...cables.map(cable => cable.x + shape.radius));
  const zmin = Math.min(...cables.map(cable => cable.z - shape.radius));
  const zmax = Math.max(...cables.map(cable => cable.z + shape.radius));
  const scale = Math.min(270 / (xmax - xmin), 228 / (zmax - zmin));
  const centreX = hasWall ? 286 : 350;
  const centreY = 174;
  const left = centreX - (xmax - xmin) * scale / 2;
  const right = centreX + (xmax - xmin) * scale / 2;
  const bottom = centreY + (zmax - zmin) * scale / 2;
  const radius = shape.radius * scale;
  const wallX = 581;
  const tickTop = 336;
  const metrics = [
    { key: 'ambient', label: '环境空气', qualifier: '输入', value: rating.ambient_temperature_c, marker: 'bg-activity-blue-strong' },
    { key: 'surface', label: '外护层表面', qualifier: '额定解', value: rating.surface_temperature_c, marker: 'bg-attention' },
    { key: 'sheath', label: '金属护套', qualifier: '额定解', value: rating.sheath_temperature_c, marker: 'bg-copper' },
    { key: 'limit', label: '导体温限', qualifier: '额定边界', value: rating.conductor_limit_c, marker: 'bg-error' },
  ];
  const diameter = rating.diameter_m;
  return <figure className="m-0 overflow-hidden rounded-xl border border-line" aria-labelledby={title}>
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
      <div>
        <h3 id={title} className="m-0 text-sm font-semibold">自由空气敷设断面</h3>
        <p className="m-0 mt-1 text-xs text-ink-2">三根单芯电缆 · 接触品字形 · 非连续梯架 / 夹具</p>
      </div>
      <Badge variant="outline">{direct ? '直接日照' : '遮阳 / 无直接日照'}</Badge>
    </div>
    <svg viewBox="0 0 700 372" className="block w-full bg-activity-blue-fill" role="img"
      aria-label="按保存相对坐标绘制的三根相切单芯电缆品字形断面；墙面、支承与日照箭头均为示意">
      <defs>
        <pattern id={grid} width="24" height="24" patternUnits="userSpaceOnUse">
          <path d="M 24 0 H 0 V 24" fill="none" stroke="var(--activity-blue-line)" strokeWidth="0.8" />
        </pattern>
        <pattern id={hatch} width="8" height="8" patternUnits="userSpaceOnUse">
          <path d="M 0 8 L 8 0" fill="none" stroke="var(--activity-blue-line)" strokeWidth="1" />
        </pattern>
        <marker id={solarArrow} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--attention-ink)" />
        </marker>
      </defs>
      <rect width="700" height="372" fill={`url(#${grid})`} opacity="0.6" />
      <path d="M30 45 V30 H45 M655 30 H670 V45 M30 327 V342 H45 M655 342 H670 V327"
        fill="none" stroke="var(--activity-blue-strong)" strokeWidth="1" opacity="0.85" />
      <text x="54" y="49" fontSize="17" fontWeight="600" fill="var(--activity-blue-ink)">环境空气 {format(rating.ambient_temperature_c)}</text>
      {direct && <g stroke="var(--attention-ink)" fill="none" strokeWidth="1.5" strokeDasharray="5 4" markerEnd={`url(#${solarArrow})`}>
        <path d="M 466 40 l -40 53 M 488 40 l -40 53 M 510 40 l -40 53" />
        <text x="521" y="44" stroke="none" fill="var(--attention-ink)" fontSize="15" markerEnd="none">日照方向示意</text>
      </g>}
      <g stroke="var(--activity-blue-line)" strokeWidth="1" strokeDasharray="6 5" fill="none">
        <path d={`M${centreX} 59 V${bottom + 19} M${left - 17} ${centreY} H${right + 17}`} />
      </g>
      {cables.map(cable => {
        const x = centreX + (cable.x - (xmin + xmax) / 2) * scale;
        const y = centreY - (cable.z - (zmin + zmax) / 2) * scale;
        return <g key={cable.id} data-air-phase={cable.phase}>
          <CableGlyph shape={shape} x={x} y={y} scale={scale} />
          <circle cx={x} cy={y} r={radius} stroke="var(--activity-blue-ink)" strokeWidth="1.2" fill="none" />
          <text x={x} y={y + 5} fontSize="16" fontWeight="700" textAnchor="middle" fill="var(--text)">{cable.phase}</text>
        </g>;
      })}
      <g fill="none" stroke="var(--activity-blue-ink)" strokeWidth="1.2">
        <path d={`M${left - 11} ${bottom} H${right + 11} v 9 H${left - 11} z`} />
        <path d={`M${left + 9} ${bottom + 9} v 9 M${right - 9} ${bottom + 9} v 9`} />
      </g>
      <text x={centreX} y={bottom + 38} textAnchor="middle" fontSize="16" fill="var(--activity-blue-ink)">单层梯架支承示意</text>
      {hasWall && <g>
        <rect x={wallX} y="85" width="38" height="218" fill={`url(#${hatch})`} />
        <path d={`M${wallX} 85 V303 H${wallX + 38} M${wallX} 85 H${wallX + 38}`} stroke="var(--activity-blue-ink)" strokeWidth="1.3" fill="none" />
        <text x={wallX + 52} y="130" fontSize="14" fill="var(--activity-blue-ink)" writingMode="vertical-rl">相邻墙面示意</text>
        <g stroke="var(--activity-blue-ink)" strokeWidth="1.2" fill="none">
          <path d={`M${right} ${bottom + 2} V${tickTop + 5} M${wallX} 305 V${tickTop + 5}`} strokeDasharray="4 3" />
          <path d={`M${right} ${tickTop} H${wallX} m-8 -4 l8 4 -8 4 M${right + 8} ${tickTop - 4} l-8 4 8 4`} />
        </g>
        <text x={(right + wallX) / 2} y={tickTop - 12} textAnchor="middle" fontSize="16" fontWeight="600" fill="var(--activity-blue-ink)">净距 {(wallGap * 1000).toFixed(0)} mm</text>
      </g>}
      {Number.isFinite(diameter) && diameter > 0 && <text x="55" y="321" fontSize="15" fill="var(--activity-blue-ink)">电缆外径 Φ{(diameter * 1000).toFixed(1)} mm</text>}
      <text x="54" y="359" fontSize="14" fill="var(--activity-blue-ink)">电缆按保存坐标与名义层尺寸绘制；墙面、净距与支承位置仅示意</text>
    </svg>
    <dl className="m-0 grid grid-cols-2 gap-2 border-t border-line px-4 py-3 sm:grid-cols-4">
      {metrics.map(item => <div key={item.key} className="flex min-w-0 flex-col gap-1">
        <dt className="flex items-center gap-2 text-xs text-ink-2"><span aria-hidden className={`size-2 shrink-0 rounded-full ${item.marker}`} />{item.label}</dt>
        <dd className="m-0 pl-4 text-sm font-semibold tabular-nums" data-air-temperature={item.key}>{format(item.value)}</dd>
        <span className="pl-4 text-xs text-ink-2">{item.qualifier}</span>
      </div>)}
    </dl>
    <figcaption className="border-t border-line px-4 py-2 text-xs leading-relaxed text-ink-2">
      额定解对应允许电流 {rating.ampacity_a.toFixed(1)} A。{direct && Number.isFinite(solar) ? `保存辐照度 ${solar} W/m²。` : ''}
      断面层色区分材料，不表示温度；空气域无空间场输出。
    </figcaption>
  </figure>;
}
