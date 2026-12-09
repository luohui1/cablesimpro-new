// Display-only planar caps cut from the original, transformed CAD tessellation.
// No guessed profile: a component that has an ambiguous or open contour is left uncapped.
import { BufferAttribute, BufferGeometry, ShapeUtils, Vector2, type Matrix4 } from 'three';

const WELD_MM = 0.0001;
const PLANE_EPS_MM = 0.0000001;

export interface CadSection { geometry: BufferGeometry | null; open: boolean }
interface Ring { points: Vector2[]; area: number; parent: number; level: number }

function contains(points: Vector2[], point: Vector2) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < a.x + (b.x - a.x) * (point.y - a.y) / (b.y - a.y)) inside = !inside;
  }
  return inside;
}

export function cadSection(source: BufferGeometry, world: Matrix4, height: number): CadSection {
  const index = source.getIndex();
  const position = source.getAttribute('position');
  if (!index || !position) return { geometry: null, open: true };
  const m = world.elements;
  const nodes: Vector2[] = [];
  const vertices = new Map<string, number>();
  const adjacent: Set<number>[] = [];
  const segments = new Set<string>();
  const edges: [number, number][] = [[0, 1], [1, 2], [2, 0]];
  const x = [0, 0, 0], y = [0, 0, 0], z = [0, 0, 0];
  const keyOf = (x: number, y: number) => `${x},${y}`;
  const nodeAt = (x: number, y: number) => {
    // Search surrounding bins too: two tessellated faces can straddle a quantisation boundary.
    const gx = Math.round(x / WELD_MM), gy = Math.round(y / WELD_MM);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const found = vertices.get(keyOf(gx + i, gy + j));
      if (found !== undefined && Math.hypot(nodes[found].x - x, nodes[found].y - y) <= WELD_MM) return found;
    }
    const id = nodes.length;
    vertices.set(keyOf(gx, gy), id); nodes.push(new Vector2(x, y)); adjacent.push(new Set());
    return id;
  };
  for (let k = 0; k < index.count; k += 3) {
    for (let i = 0; i < 3; i++) {
      const id = index.getX(k + i), sx = position.getX(id), sy = position.getY(id), sz = position.getZ(id);
      x[i] = m[0] * sx + m[4] * sy + m[8] * sz + m[12];
      y[i] = m[1] * sx + m[5] * sy + m[9] * sz + m[13];
      const distance = m[2] * sx + m[6] * sy + m[10] * sz + m[14] - height;
      z[i] = Math.abs(distance) <= PLANE_EPS_MM ? 0 : distance;
    }
    if (z.every(d => d === 0)) continue; // the mesh already owns coplanar triangles
    if (z.every(d => d > 0) || z.every(d => d < 0)) continue;
    const hits = new Set<number>();
    for (const [a, b] of edges) {
      if (z[a] === 0) hits.add(nodeAt(x[a], y[a]));
      if ((z[a] > 0 && z[b] < 0) || (z[a] < 0 && z[b] > 0)) {
        const t = z[a] / (z[a] - z[b]);
        hits.add(nodeAt(x[a] + (x[b] - x[a]) * t, y[a] + (y[b] - y[a]) * t));
      }
    }
    if (hits.size !== 2) continue;
    const [a, b] = [...hits].sort((l, r) => l - r);
    const pair = keyOf(a, b);
    if (!segments.has(pair)) { segments.add(pair); adjacent[a].add(b); adjacent[b].add(a); }
  }
  if (!segments.size) return { geometry: null, open: false };
  if (adjacent.some(neighbors => neighbors.size !== 0 && neighbors.size !== 2)) return { geometry: null, open: true };
  const rings: Ring[] = [];
  const used = new Set<number>();
  for (let i = 0; i < nodes.length; i++) {
    if (used.has(i) || !adjacent[i].size) continue;
    const points: Vector2[] = [];
    let from = -1, to = i;
    do {
      if (used.has(to)) return { geometry: null, open: true };
      used.add(to); points.push(nodes[to]);
      const next = [...adjacent[to]].find(candidate => candidate !== from);
      if (next === undefined) return { geometry: null, open: true };
      from = to; to = next;
    } while (to !== i);
    const area = Math.abs(ShapeUtils.area(points));
    if (points.length >= 3 && area > WELD_MM ** 2) rings.push({ points, area, parent: -1, level: 0 });
  }
  rings.sort((a, b) => b.area - a.area);
  const caps: number[] = [];
  let intendedArea = 0, drawnArea = 0;
  for (const [i, ring] of rings.entries()) {
    for (let j = i - 1; j >= 0; j--) if (contains(rings[j].points, ring.points[0])) {
      ring.parent = j; ring.level = rings[j].level + 1; break;
    }
  }
  for (const [i, ring] of rings.entries()) {
    intendedArea += (ring.level % 2 ? -1 : 1) * ring.area;
    if (ring.level % 2) continue;
    const holes = rings.filter(candidate => candidate.parent === i).map(candidate => candidate.points);
    const faces = ShapeUtils.triangulateShape(ring.points, holes);
    const flattened = ring.points.concat(...holes);
    for (const [i, j, k] of faces) {
      const a = flattened[i], b = flattened[j], c = flattened[k];
      const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      if (Math.abs(cross) <= WELD_MM ** 2) continue;
      drawnArea += Math.abs(cross) * .5;
      const points = cross > 0 ? [a, b, c] : [a, c, b];
      for (const point of points) caps.push(point.x, point.y, height);
    }
  }
  // Earcut can return a partial triangulation for self-intersecting outlines. Never patch that with a guessed disk.
  if (!caps.length || Math.abs(intendedArea - drawnArea) > Math.max(.00001, intendedArea * .0001)) return { geometry: null, open: true };
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(Float32Array.from(caps), 3));
  geometry.computeVertexNormals();
  return { geometry, open: false };
}
