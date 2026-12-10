// The soil temperature field of a run, as the method published it.
//
// The method publishes the field on a coarse display grid (cells of 5 to 6 cm, wider than a cable radius)
// and states the model behind it: mirror line sources with each cable's total loss at the saved load.
// Drawn from the grid alone, isotherms near a cable would be polygons. So the display evaluates the stated
// model at every pixel, and before doing so compares it with every published node. If any node differs,
// the display falls back to the published nodes with linear interpolation. No temperature is invented here.
import type { SceneTemperature } from './scene';
import { temperatureAt, type ProbeField, type FieldSource } from './field-probe';
export { temperatureAt } from './field-probe';
import { TEMPERATURE_FIELD, type DomainDocument, type RunRecord, type TemperatureField } from '@shared/types';

export interface FieldModel extends ProbeField {
  nodes: number;
  /** Largest difference between the closed form and a published node, in kelvin. */
  deviation: number;
  hottest: number;
}

const TOLERANCE_K = 1e-6;

const TRACE = 'x-cablesim.iec60287-trace';
type SavedCase = RunRecord['result']['cases'][number];
type SoilTrace = {
  soil_view?: { reason?: string };
  operating?: { cable_states?: { entity: string; total_loss_w_m: number }[] };
};

function traceOf(result: SavedCase | undefined) {
  return result?.artifacts[TRACE] as SoilTrace | undefined;
}

export function fieldNotice(result: SavedCase | undefined): string {
  return traceOf(result)?.soil_view?.reason ?? '这条记录没有保存土壤温度场。';
}

/**
 * Read the solver's canonical operating temperatures for the archived case.
 * No rated values, live inputs, another case, or inferred temperatures are permitted.
 */
export function savedConductorTemperatures(result: SavedCase | undefined, document: DomainDocument): SceneTemperature[] {
  if (result?.status !== 'succeeded' || !Array.isArray(result.results)) return [];
  const placed = new Set(document.sections[0]?.placements.map(item => item.cable));
  const entries = new Map<string, SceneTemperature>();
  for (const item of result.results) {
    if (typeof item !== 'object' || item === null) continue;
    const row = item as Record<string, unknown>;
    if (row.key !== 'conductor_temperature' || row.type !== 'quantity' || row.case !== 'operating'
      || row.status !== 'available' || row.unit !== 'K' || typeof row.entity !== 'string'
      || !placed.has(row.entity) || typeof row.value !== 'number' || !Number.isFinite(row.value) || row.value < 0) continue;
    entries.set(row.entity, { id: row.entity, conductor_c: row.value - 273.15 });
  }
  return [...entries.values()];
}

export function fieldModel(record: RunRecord | undefined, caseId = 'main', document: DomainDocument | null | undefined = record?.document): FieldModel | null {
  const result = record?.result.cases.find(item => item.case_id === caseId && item.status === 'succeeded');
  const field = result?.artifacts[TEMPERATURE_FIELD] as TemperatureField | undefined;
  const boundary = document?.sections[0]?.medium.surface_temperature;
  if (!field || boundary === undefined || !field.temperature_k.length || !field.mesh.triangles.length) return null;
  const ambient = boundary - 273.15;
  const published = field.temperature_k.map(value => value - 273.15);
  const view = field.analytical_soil_view;
  let sources: FieldSource[] = [];
  let deviation = Number.POSITIVE_INFINITY;
  if (view?.model === 'kennelly-image-line-sources' && view.condition === 'operating') {
    const states = traceOf(result)?.operating?.cable_states ?? [];
    const positions = document?.sections[0]?.placements ?? [];
    sources = states.flatMap(state => {
      const cable = positions.find(position => position.cable === state.entity);
      return !cable || !Number.isFinite(state.total_loss_w_m) ? [] : [{
        x: cable.x, z: cable.z, k: view.soil_thermal_resistivity_k_m_w * state.total_loss_w_m / (2 * Math.PI),
      }];
    });
    if (sources.length && sources.length === states.length) {
      deviation = 0;
      field.mesh.points.forEach(([x, z], index) => {
        deviation = Math.max(deviation, Math.abs(temperatureAt(ambient, sources, x, z) - published[index]));
      });
    }
  }
  const analyticBounds = { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity };
  for (const [x, z] of field.mesh.points) {
    analyticBounds.left = Math.min(analyticBounds.left, x);
    analyticBounds.right = Math.max(analyticBounds.right, x);
    analyticBounds.bottom = Math.min(analyticBounds.bottom, z);
    analyticBounds.top = Math.max(analyticBounds.top, z);
  }
  const regions = view?.excluded_regions;
  // Criteria are explicit and verified; absent/incomplete exclusion metadata
  // falls back to sampling the published triangles rather than the formula.
  const exclusions = Array.isArray(regions) && regions.length > 0 && regions.every(region =>
    Array.isArray(region.center_m) && region.center_m.length === 2 && region.center_m.every(Number.isFinite)
    && Number.isFinite(region.radius_m) && region.radius_m > 0) ? regions : null;
  return {
    ambient, analyticBounds, exclusions,
    kind: deviation <= TOLERANCE_K ? 'analytic' : 'mesh',
    sources,
    nodes: published.length,
    deviation,
    hottest: Math.max(...published),
    mesh: { points: field.mesh.points, triangles: field.mesh.triangles, celsius: Float32Array.from(published) },
  };
}

/** Where a temperature level lies on a ray from a point, by bisection. Temperature falls along the ray beyond `from`. */
export function levelOnRay(model: FieldModel, level: number, origin: [number, number], angle: number, from: number, to: number): [number, number] | null {
  const at = (distance: number): [number, number] => [origin[0] + Math.cos(angle) * distance, origin[1] + Math.sin(angle) * distance];
  const value = (distance: number) => temperatureAt(model.ambient, model.sources, ...at(distance));
  if (!(value(from) > level && value(to) < level)) return null;
  let near = from;
  let far = to;
  for (let step = 0; step < 40; step += 1) {
    const middle = (near + far) / 2;
    if (value(middle) > level) near = middle; else far = middle;
  }
  return at((near + far) / 2);
}
