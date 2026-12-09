// One cable in section, drawn to scale from its real layers. Materials keep their token colours;
// only the conductor takes the temperature colour when a result is shown.
import type { CableShape, Ring, Tone } from '@shared/geometry';

const FILL: Record<Tone, string> = {
  conductor: 'var(--conductor)',
  aluminium: 'color-mix(in oklab, var(--material-metal) 65%, var(--surface))',
  semi: 'var(--material-semi)',
  insulation: 'var(--material-insulation)',
  metal: 'var(--material-metal)',
  sheath: 'var(--material-sheath)',
  fill: 'color-mix(in oklab, var(--material-insulation) 72%, var(--material-metal))',
};
const EDGE = 'color-mix(in oklab, var(--text) 38%, transparent)';
export const TONE_FILL = FILL;

function ringPath(ring: Ring, x: number, y: number, scale: number): string {
  const profile = ring.profile!;
  const inner = ring.inner * scale, outer = ring.outer * scale;
  const half = profile.angle_rad / 2;
  const a = profile.rotation_rad - half, b = profile.rotation_rad + half;
  const cx = x + ring.cx * scale, cy = y - ring.cz * scale;
  const ox1 = cx + outer * Math.cos(a), oy1 = cy - outer * Math.sin(a);
  const ox2 = cx + outer * Math.cos(b), oy2 = cy - outer * Math.sin(b);
  const large = profile.angle_rad > Math.PI ? 1 : 0;
  if (inner <= 0) return `M ${cx} ${cy} L ${ox1} ${oy1} A ${outer} ${outer} 0 ${large} 1 ${ox2} ${oy2} Z`;
  const ix2 = cx + inner * Math.cos(b), iy2 = cy - inner * Math.sin(b);
  const ix1 = cx + inner * Math.cos(a), iy1 = cy - inner * Math.sin(a);
  return `M ${ix1} ${iy1} L ${ox1} ${oy1} A ${outer} ${outer} 0 ${large} 1 ${ox2} ${oy2} L ${ix2} ${iy2} A ${inner} ${inner} 0 ${large} 0 ${ix1} ${iy1} Z`;
}

export function CableGlyph({ shape, x, y, scale, conductor }: { shape: CableShape; x: number; y: number; scale: number; conductor?: string }) {
  const radius = shape.radius * scale;
  const common = shape.rings.filter(ring => !ring.core);
  const cores = Map.groupBy(shape.rings.filter(ring => ring.core), ring => ring.core as string);
  const colour = (ring: Ring) => ring.role === 'conductor' && conductor ? conductor : FILL[ring.tone];

  // At a few pixels the layers cannot be told apart: outline and conductors only.
  if (radius < 7) {
    return <g>
      <circle cx={x} cy={y} r={radius} fill={FILL.sheath} stroke={EDGE} strokeWidth={0.75} />
      {[...cores.values()].map(rings => {
        const ring = rings[0];
        return ring.profile
          ? <path key={ring.id} d={ringPath(ring, x, y, scale)} fill={colour(ring)} />
          : <circle key={ring.id} cx={x + ring.cx * scale} cy={y - ring.cz * scale} r={Math.max(1.2, ring.outer * scale)} fill={colour(ring)} />;
      })}
    </g>;
  }

  // Outer layers first, so each disc leaves its own ring visible around the next one.
  const stack = (rings: Ring[]) => {
    const ordered = [...rings].sort((a, b) => b.outer - a.outer);
    return <>
      {ordered.map(ring => ring.profile
        ? <path key={ring.id} d={ringPath(ring, x, y, scale)} fill={colour(ring)} />
        : <circle key={ring.id} cx={x + ring.cx * scale} cy={y - ring.cz * scale} r={ring.outer * scale} fill={colour(ring)} />)}
      {/* A layer thinner than a pixel would vanish; it is drawn as a line at its real radius. */}
      {ordered.filter(ring => ring.inner > 0 && (ring.outer - ring.inner) * scale < 1.1).map(ring => ring.profile
        ? <path key={`${ring.id}/line`} d={ringPath(ring, x, y, scale)} fill="none" stroke={colour(ring)} strokeWidth={1.1} />
        : <circle key={`${ring.id}/line`} cx={x + ring.cx * scale} cy={y - ring.cz * scale} r={((ring.inner + ring.outer) / 2) * scale}
          fill="none" stroke={colour(ring)} strokeWidth={1.1} />)}
    </>;
  };

  return <g>
    {stack(common)}
    {[...cores.values()].map(rings => <g key={rings[0].id}>{stack(rings)}</g>)}
    <circle cx={x} cy={y} r={radius} fill="none" stroke={EDGE} strokeWidth={0.75} />
  </g>;
}
