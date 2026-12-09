// What the rating workbench asks of the host before a project exists: the starting point of a new project for one cable.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { RatingStart } from '../shared/rating-types.ts';
import type { LibraryEntry, ProjectView, RatingPreflight, RunRecord } from '../shared/types.ts';
import { type App, createApp } from '../host/server.ts';

const home = mkdtempSync(join(tmpdir(), 'cable-studio-rating-'));
let app: App;
let base: string;

before(async () => {
  app = createApp({ home, runtime: null });
  await new Promise<void>(done => app.server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});

after(async () => {
  await app.close();
  rmSync(home, { recursive: true, force: true });
});

async function op<T>(id: string, params: unknown): Promise<{ status: number; body: T & { error?: { code: string; message: string } } }> {
  const response = await fetch(`${base}/api/ops/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params) });
  return { status: response.status, body: await response.json() };
}

test('a new project starts from what the host says for the chosen cable, and sending that back changes nothing', async () => {
  // The link from a type to the rating workbench carries the library id (/workbench?model=<id>): every id the library lists works.
  const library = await (await fetch(`${base}/api/library`)).json() as LibraryEntry[];
  const entry = library.find(item => item.id === 'huayuan.yjv22-15kv-240')!;
  assert.ok(entry, 'the public 3×240 is in the library that comes with the software');

  const start = await op<RatingStart>('rating.start', { model_id: entry.id });
  assert.equal(start.status, 200, JSON.stringify(start.body));
  assert.equal(start.body.model.id, entry.id);
  assert.equal(start.body.model.name, entry.name);
  assert.equal(start.body.model.construction, 'three_core');
  const kinds = start.body.layouts.map(layout => layout.kind);
  assert.ok(kinds.includes('three_core_buried_single') && !kinds.includes('trefoil'), 'a three-core cable is offered three-core layouts only');
  assert.equal(start.body.installation.layout, 'three_core_buried_single');
  assert.ok(start.body.conditions.currents_a.length >= 1 && start.body.conditions.soil_thermal_resistivity > 0);

  // The form sends the values it shows; the host sees no change, so the project stays as the method started it.
  const created = await op<ProjectView>('project.create', { name: '起点核对', model_id: entry.id });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const project = created.body.meta.id;
  const same = await op<{ changes: unknown[]; view: ProjectView }>('installation.set', { project, layout: start.body.installation.layout, depth_m: start.body.installation.depth_m, bonding: start.body.installation.bonding });
  assert.deepEqual(same.body.changes, []);
  const sameConditions = await op<{ changes: unknown[]; view: ProjectView }>('conditions.set', { project, soil_thermal_resistivity: start.body.conditions.soil_thermal_resistivity,
    ambient_temperature_c: start.body.conditions.ambient_temperature_c, current_a: start.body.conditions.currents_a[0] });
  assert.deepEqual(sameConditions.body.changes, []);
  assert.equal(sameConditions.body.view.inputs_sha256, created.body.inputs_sha256);
});

test('an id the library does not have is refused in the host\'s words, and the agent is not offered the operation', async () => {
  const refused = await op('rating.start', { model_id: 'no-such-model' });
  assert.equal(refused.status, 404);
  assert.match(refused.body.error!.message, /产品库里没有这个规格/);
  assert.ok(!app.studio.agentOperations().some(operation => operation.id === 'rating.start'));
});

test('three-core single duct and two horizontal circuits use the saved geometry and real steady method', { timeout: 90_000 }, async () => {
  const model_id = 'huayuan.yjv22-15kv-240';
  const start = (await op<RatingStart>('rating.start', { model_id })).body;
  const cases = [
    { layout: 'three_core_buried_single', count: 1, ducted: false },
    { layout: 'three_core_ducts_single', count: 1, ducted: true },
    { layout: 'three_core_buried_double', count: 2, ducted: false },
    { layout: 'three_core_ducts_double', count: 2, ducted: true },
  ];
  const ratings: number[] = [];
  for (const { layout, count, ducted } of cases) {
    const option = start.layouts.find(item => item.kind === layout);
    assert.equal(option?.circuits, count);
    assert.equal(option.ducted, ducted);
    const created = await op<ProjectView>('project.create', { name: layout, model_id });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const project = created.body.meta.id;
    const conditions = await op('conditions.set', { project, currents_a: count === 1 ? [330] : [330, 220] });
    assert.equal(conditions.status, 200, JSON.stringify(conditions.body));
    const setup = await op<{ view: ProjectView }>('installation.set', {
      project, layout, depth_m: 0.8, ...(count === 2 && { spacing_m: 0.30 }),
      ...(ducted && { duct: { inner_diameter_m: 0.125, outer_diameter_m: 0.14, thermal_resistivity: 4 } }),
    });
    assert.equal(setup.status, 200, JSON.stringify(setup.body));
    const section = setup.body.view.preview!.document.sections[0];
    assert.deepEqual(section.placements.map(p => [p.x, p.z]), count === 1 ? [[0, -0.8]] : [[-0.15, -0.8], [0.15, -0.8]]);
    assert.equal(section.enclosures?.length, ducted ? count : 0);
    if (ducted) {
      for (const [i, pipe] of section.enclosures!.entries()) {
        assert.equal(pipe.inner_diameter, 0.125);
        assert.equal(pipe.outer_diameter, 0.14);
        assert.deepEqual(pipe.contains, [section.placements[i].cable]);
      }
      assert.equal(setup.body.view.preview!.document.materials.find(m => m.id === 'material/duct')?.thermal_resistivity, 4);
    }
    const prior = await op<RatingPreflight>('run.preflight', { project });
    assert.equal(prior.body.status, 'limited', JSON.stringify(prior.body));
    assert.ok(prior.body.checks.some(c => c.label === '方法适用性' && c.status === 'pass'));
    const rated = await op<RunRecord>('run.rate', { project });
    assert.equal(rated.body.status, 'succeeded', JSON.stringify(rated.body).slice(0, 1000));
    assert.equal(rated.body.inputs_sha256, prior.body.evidence.inputs_sha256);
    assert.equal(rated.body.summary?.ampacity?.basis, count === 1 ? 'single_circuit' : 'common');
    assert.equal(rated.body.summary?.verification?.passed, true);
    const operating = rated.body.summary!.operating!.cables;
    assert.deepEqual(operating.map(state => state.current_a), count === 1 ? [330] : [330, 220]);
    assert.ok(operating.every(state => ducted === (state.thermal_k_m_w.t4_wall > 0)));
    assert.ok(operating.every(state => count === 2 ? state.mutual_rise_k > 0 : state.mutual_rise_k === 0));
    ratings.push(rated.body.summary!.ampacity!.value_a);
  }
  assert.ok(ratings[1] < ratings[0] && ratings[2] < ratings[0] && ratings[3] < ratings[1], String(ratings));
});


test('periodic response saves a sourced absolute-temperature assessment without changing the sealed IEC input', async () => {
  const result = await op<{
    input: Record<string, unknown>;
    assessment: { ambient_temperature_c: number; conductor_limit_c: number; source: string };
    result: { peak_temperature_rise_k: number; cycle_temperature_curve: { time_s: number; temperature_rise_k: number }[] };
  }>('periodic-rating.run', {
    circuit_id: 'circuit/periodic-assessment',
    reference_current_a: 100,
    initial_current_a: 0,
    initial_to_reference_resistance_ratio: 1,
    steady_joule_rise_k: 100,
    rated_response: [
      { time_s: 0, rise_k: 0 },
      { time_s: 10, rise_k: 50 },
      { time_s: 20, rise_k: 100 },
    ],
    load_cycle: [{ duration_s: 60, current_a: 100 }],
    response_source: 'independent analytic constant-current step-response fixture',
    source: 'periodic host integration test',
    ambient_temperature_c: 25,
    conductor_limit_c: 90,
    temperature_limit_source: 'explicit test-only conductor limit',
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.result.peak_temperature_rise_k, 100);
  assert.ok(result.body.result.cycle_temperature_curve.length >= 2);
  assert.deepEqual(result.body.assessment, {
    ambient_temperature_c: 25,
    conductor_limit_c: 90,
    source: 'explicit test-only conductor limit',
  });
  assert.equal('ambient_temperature_c' in result.body.input, false);
  assert.equal('conductor_limit_c' in result.body.input, false);
  assert.equal('temperature_limit_source' in result.body.input, false);

  const refused = await op('periodic-rating.run', {
    circuit_id: 'circuit/invalid-assessment',
    reference_current_a: 100,
    initial_current_a: 0,
    initial_to_reference_resistance_ratio: 1,
    steady_joule_rise_k: 100,
    rated_response: [{ time_s: 0, rise_k: 0 }, { time_s: 20, rise_k: 100 }],
    load_cycle: [{ duration_s: 60, current_a: 100 }],
    response_source: 'test fixture',
    source: 'test fixture',
    ambient_temperature_c: 90,
    conductor_limit_c: 90,
    temperature_limit_source: 'invalid limit',
  });
  assert.equal(refused.status, 422);
  assert.equal(refused.body.error?.code, 'PERIODIC_TEMPERATURE_LIMIT_INVALID');
});
