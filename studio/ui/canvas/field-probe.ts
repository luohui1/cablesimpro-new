// Probe only the saved field domain. The analytic continuation beyond the
// published grid, and the source singularities within solids, are not readings.
type Point = [number, number];
export interface FieldSource { x: number; z: number; /** Soil resistivity × loss / 2π, in kelvin. */ k: number }
export interface ProbeFieldDomain {
  analyticBounds: { left: number; right: number; bottom: number; top: number };
  /** null: the artifact did not describe exclusions; only its triangles are safe. */
  exclusions: { center_m: Point; radius_m: number }[] | null;
}
export interface ProbeField extends ProbeFieldDomain {
  ambient: number;
  kind: 'analytic' | 'mesh';
  sources: FieldSource[];
  mesh: { points: Point[]; triangles: [number, number, number][]; celsius: Float32Array<ArrayBuffer> };
}
export type FieldReading =
  | { kind: 'analytic' | 'mesh'; celsius: number }
  | { kind: 'unavailable'; reason: 'above-ground' | 'excluded' | 'outside' };

export function temperatureAt(ambient: number, sources: FieldSource[], x: number, z: number): number {
  let temperature = ambient;
  for (const source of sources) {
    const direct = Math.hypot(x - source.x, z - source.z);
    const mirrored = Math.hypot(x - source.x, z + source.z);
    temperature += source.k * Math.log(mirrored / Math.max(direct, 1e-9));
  }
  return temperature;
}

function interpolate({ points, triangles, celsius }: ProbeField['mesh'], x: number, z: number): number | undefined {
  // Tolerance covers only floating-point rounding on an edge. It does not
  // authorize graphic extrapolation into a missing triangle or a solid region.
  const epsilon = 1e-10;
  for (const [i, j, k] of triangles) {
    const a = points[i], b = points[j], c = points[k];
    if (!a || !b || !c) continue;
    if (x < Math.min(a[0], b[0], c[0]) - epsilon || x > Math.max(a[0], b[0], c[0]) + epsilon
      || z < Math.min(a[1], b[1], c[1]) - epsilon || z > Math.max(a[1], b[1], c[1]) + epsilon) continue;
    const [abx, abz, acx, acz] = [b[0] - a[0], b[1] - a[1], c[0] - a[0], c[1] - a[1]];
    const determinant = abx * acz - abz * acx;
    if (!Number.isFinite(determinant) || determinant === 0) continue;
    const bx = ((x - a[0]) * acz - (z - a[1]) * acx) / determinant;
    const cx = (abx * (z - a[1]) - abz * (x - a[0])) / determinant;
    const ax = 1 - bx - cx;
    if (Math.min(ax, bx, cx) < -epsilon) continue;
    const value = ax * celsius[i] + bx * celsius[j] + cx * celsius[k];
    if (Number.isFinite(value)) return value;
  }
  return undefined;
}

/** Reading at the cursor from the exact saved operative field, not a screen colour. */
export function probeSoilField(field: ProbeField, x: number, z: number): FieldReading {
  const { left, right, bottom, top } = field.analyticBounds;
  if (!Number.isFinite(x) || !Number.isFinite(z)) return { kind: 'unavailable', reason: 'outside' };
  if (z > 0) return { kind: 'unavailable', reason: 'above-ground' };
  if (x < left || x > right || z < bottom || z > top) return { kind: 'unavailable', reason: 'outside' };
  if (field.exclusions?.some(region => Math.hypot(x - region.center_m[0], z - region.center_m[1]) <= region.radius_m)) {
    return { kind: 'unavailable', reason: 'excluded' };
  }
  if (field.kind === 'analytic' && field.exclusions) {
    const celsius = temperatureAt(field.ambient, field.sources, x, z);
    if (Number.isFinite(celsius)) return { kind: 'analytic', celsius };
  } else {
    const celsius = interpolate(field.mesh, x, z);
    if (celsius !== undefined) return { kind: 'mesh', celsius };
  }
  return { kind: 'unavailable', reason: 'outside' };
}
