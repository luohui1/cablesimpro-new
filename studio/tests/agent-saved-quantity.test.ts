import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CableState, RunRecord } from '../shared/types.ts';
import { savedQuantity } from '../ui/agent/cards/saved-quantity.ts';

const cable = (id: string, circuit: string, phase: string, hot: number) => ({
  id, circuit, phase, conductor_c: hot, limit_c: 90, surface_c: 35, sheath_c: 45,
  losses_w_m: { conductor: 5, sheath: 0, dielectric: 0.2, total: 5.2 },
} as CableState);

function archived(): RunRecord {
  const cables = [cable('c1/a', 'c1', 'A', 51), cable('c1/b', 'c1', 'B', 55), cable('c2/all', 'c2', 'L1L2L3', 50)];
  return { summary: { ampacity: { value_a: 442, basis_name: '每回路共同上限', meaning: '两回同时运行' },
    circuits: [{ id: 'c1', label: '进线', ampacity_a: 460 }, { id: 'c2', label: '馈线', ampacity_a: null, error: { message: '该回路未求得上限' } }],
    operating: { cables, hottest_cable: 'c1/b' },
    rated: { cables: [cable('c1/a', 'c1', 'A', 90)] },
  } } as RunRecord;
}

test('keeps system ampacity basis, circuit results and exact refusals distinct', () => {
  const result = savedQuantity(archived(), 'ampacity');
  assert.deepEqual(result.groups.map(x => x.label), ['每回路共同上限', '进线', '馈线']);
  assert.deepEqual(result.groups[0].facts, [{ label: '允许电流', value: 442, unit: 'A' }]);
  assert.equal(result.groups[2].note, '该回路未求得上限');
  assert.equal(result.note, '两回同时运行');
});

test('shows only requested quantity and preserves recorded circuit, phase and zero-valued losses', () => {
  const run = archived();
  const thermal = savedQuantity(run, 'temperature');
  assert.deepEqual(thermal.groups.map(x => x.label), ['进线', '馈线']);
  assert.deepEqual(thermal.groups[0].cables?.map(x => x.label), ['A 相', 'B 相']);
  assert.equal(thermal.groups[1].cables?.[0]?.label, '三芯电缆');
  assert.equal(thermal.groups[0].cables?.[1]?.hottest, true);
  assert.equal(thermal.groups[0].cables?.[0]?.facts.find(x => x.label === '导体')?.value, 51);
  assert.ok(thermal.groups.every(x => x.cables?.every(y => y.facts.every(z => z.unit === '°C'))));
  const loss = savedQuantity(run, 'loss');
  assert.equal(loss.groups[0].cables?.[0]?.facts.find(x => x.label === '金属屏蔽或护套')?.value, 0);
  assert.ok(loss.groups.every(x => x.cables?.every(y => !y.hottest && y.facts.every(z => z.unit === 'W/m'))));
});

test('missing saved-load data never borrows from rated results and unknown phases are not invented', () => {
  const run = archived();
  run.summary!.operating!.cables = [];
  run.summary!.operating!.error = { code: 'HELD_REFUSED', message: '原负荷没有稳态结果' };
  assert.deepEqual(savedQuantity(run, 'temperature'), { groups: [], note: '原负荷没有稳态结果' });
  run.summary!.operating!.cables = [cable('x', 'hidden', '', NaN)];
  const unknown = savedQuantity(run, 'temperature').groups[0];
  assert.equal(unknown.label, '未标注回路');
  assert.equal(unknown.cables?.[0]?.label, '未标注相别');
  assert.equal(unknown.cables?.[0]?.facts.some(x => x.label === '导体'), false);
});
