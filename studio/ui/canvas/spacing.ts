import type { Scene, SceneCable } from './scene';

/**
 * A horizontal dimension refers to the outside of like objects, not to template
 * defaults or the closest points between arbitrarily oriented circles.
 */
export function horizontalSpacing(scene: Pick<Scene, 'ducts'>, a: SceneCable, b: SceneCable) {
  const center = b.x - a.x;
  if (!Number.isFinite(center) || center <= 0 || Math.abs(a.z - b.z) > 1e-6) return null;
  const radii = [a.radius, b.radius] as const;
  const outside = (radius: readonly [number, number], kind: '电缆' | '管间') => {
    const distance = center - radius[0] - radius[1];
    // Exact contact can differ by floating-point noise; actual overlap is not a gap.
    const clear = distance >= -1e-9 ? Math.max(0, distance) : null;
    return { center, radius, clear, kind };
  };
  if (!a.enclosure && !b.enclosure) return outside(radii, '电缆');
  const duct = (cable: SceneCable) => scene.ducts.find(item =>
    item.id === cable.enclosure && item.type === 'duct' &&
    item.contains.length === 1 && item.contains[0] === cable.id &&
    Math.abs(item.x - cable.x) < 1e-6 && Math.abs(item.z - cable.z) < 1e-6);
  const left = duct(a)?.outer_diameter;
  const right = duct(b)?.outer_diameter;
  if (typeof left !== 'number' || typeof right !== 'number' || !Number.isFinite(left) || !Number.isFinite(right) || left <= 0 || right <= 0)
    return { center, radius: radii, clear: null, kind: null };
  return outside([left / 2, right / 2], '管间');
}
