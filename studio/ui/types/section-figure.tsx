// The cable in section, to scale, drawn from the layers of the saved version with the canvas's own glyph. A layer picked in
// the table is outlined in the selection colour.
import type { CableShape } from '@shared/geometry';
import { CableGlyph } from '@/canvas/cable-glyph';

const SIZE = 240;

function sectorOutline(ring: import('@shared/geometry').Ring, scale: number): string {
  const profile = ring.profile!;
  const cx = SIZE / 2 + ring.cx * scale, cy = SIZE / 2 - ring.cz * scale;
  const half = profile.angle_rad / 2, a = profile.rotation_rad - half, b = profile.rotation_rad + half;
  const outer = ring.outer * scale, inner = ring.inner * scale;
  const ox1 = cx + outer * Math.cos(a), oy1 = cy - outer * Math.sin(a);
  const ox2 = cx + outer * Math.cos(b), oy2 = cy - outer * Math.sin(b);
  const large = profile.angle_rad > Math.PI ? 1 : 0;
  if (inner <= 0) return `M ${cx} ${cy} L ${ox1} ${oy1} A ${outer} ${outer} 0 ${large} 1 ${ox2} ${oy2} Z`;
  const ix1 = cx + inner * Math.cos(a), iy1 = cy - inner * Math.sin(a);
  const ix2 = cx + inner * Math.cos(b), iy2 = cy - inner * Math.sin(b);
  return `M ${ix1} ${iy1} L ${ox1} ${oy1} A ${outer} ${outer} 0 ${large} 1 ${ox2} ${oy2} L ${ix2} ${iy2} A ${inner} ${inner} 0 ${large} 0 ${ix1} ${iy1} Z`;
}

export function SectionFigure({ shape, label, role, coreIds }: { shape: CableShape; label: string; role: string | null; coreIds?: string[] }) {
  const scale = (SIZE * 0.46) / shape.radius;
  const picked = role ? shape.rings.filter(ring => ring.role === role && (!coreIds || Boolean(ring.core && coreIds.includes(ring.core)))) : [];
  return <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="h-full w-full" role="img" aria-label={label}>
    <CableGlyph shape={shape} x={SIZE / 2} y={SIZE / 2} scale={scale} />
    {picked.map(ring => {
      const x = SIZE / 2 + ring.cx * scale;
      const y = SIZE / 2 - ring.cz * scale;
      return <g key={ring.id} fill="none" stroke="var(--copper)" strokeWidth={1.5}>
        {ring.profile ? <path d={sectorOutline(ring, scale)} /> : <>{ring.inner > 0 && <circle cx={x} cy={y} r={ring.inner * scale} />}<circle cx={x} cy={y} r={ring.outer * scale} /></>}
      </g>;
    })}
  </svg>;
}
