import assert from 'node:assert/strict';
import test from 'node:test';
import { probeSoilField, temperatureAt, type ProbeField } from '../ui/canvas/field-probe.ts';

const grid: ProbeField = {
  ambient: 20, kind: 'mesh', sources: [],
  analyticBounds: { left: 0, right: 2, bottom: -2, top: 0 },
  exclusions: null,
  mesh: {
    points: [[0, 0], [2, 0], [0, -2], [2, -2]],
    triangles: [[0, 1, 2]],
    celsius: Float32Array.from([20, 24, 30, 34]),
  },
};

test('soil probe returns the exact saved vertex and barycentric interpolation within a triangle', () => {
  assert.deepEqual(probeSoilField(grid, 0, -2), { kind: 'mesh', celsius: 30 });
  assert.deepEqual(probeSoilField(grid, 0.5, -0.5), { kind: 'mesh', celsius: 23.5 });
  assert.deepEqual(probeSoilField(grid, 1, -1), { kind: 'mesh', celsius: 27 });
});

test('soil probe does not extrapolate across a grid hole or beyond published coordinates', () => {
  for (const [x, z] of [[1.8, -1.8], [2.1, -1], [1, -3], [NaN, -1]]) {
    assert.deepEqual(probeSoilField(grid, x, z), { kind: 'unavailable', reason: 'outside' });
  }
  assert.deepEqual(probeSoilField(grid, 0, 0.01), { kind: 'unavailable', reason: 'above-ground' });
});

test('verified analytical field matches its model at a sampled node and excludes buried solids', () => {
  const model: ProbeField = {
    ...grid,
    kind: 'analytic',
    sources: [{ x: 1, z: -1, k: 4 }],
    exclusions: [{ center_m: [1, -1], radius_m: 0.3 }],
  };
  const expected = temperatureAt(model.ambient, model.sources, 0, -2);
  assert.deepEqual(probeSoilField(model, 0, -2), { kind: 'analytic', celsius: expected });
  assert.deepEqual(probeSoilField(model, 0.5, 0), { kind: 'analytic', celsius: 20 });
  assert.deepEqual(probeSoilField(model, 1, -1), { kind: 'unavailable', reason: 'excluded' });
  assert.deepEqual(probeSoilField(model, 3, -1), { kind: 'unavailable', reason: 'outside' });
});

test('without exclusion metadata the analytic field does not probe a hole', () => {
  assert.deepEqual(probeSoilField({ ...grid, kind: 'analytic' }, 0.5, -0.5), { kind: 'mesh', celsius: 23.5 });
  assert.deepEqual(probeSoilField({ ...grid, kind: 'analytic' }, 1.8, -1.8), { kind: 'unavailable', reason: 'outside' });
});
