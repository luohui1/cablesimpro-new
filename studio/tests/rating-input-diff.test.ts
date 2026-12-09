import assert from 'node:assert/strict';
import test from 'node:test';
import { compareSavedRatingInputs } from '../host/rating-input-diff.ts';
import { inputsDigest } from '../host/store.ts';
import type { Parts } from '../shared/types.ts';

const inputs = (): Parts => ({
  cable: { id: 'c-1', version: '1', name: '三芯 240', content_sha256: 'original', family: '三芯', state: 'public',
    source: 'test', payload: { cable_type: { id: 'c', label: 'c', construction: 'three_core',
      rating: { u0: 8700, max_conductor_temperature: {} }, cores: [], common_layers: [] }, materials: [] },
    method_defaults: {}, method_parameters: {}, summary: { construction: 'three_core', cores: 3, area_mm2: 240, u0_v: 8700, outer_diameter_m: 0.07 } },
  installation: { layout: 'burial', depth_m: 1.2, spacing_m: null, duct: null, backfill: null, bonding: 'both_ends' },
  conditions: { soil_thermal_resistivity: 1.2, ambient_temperature_c: 25, frequency_hz: 50, system_voltage_v: 15000, currents_a: [250, 270] },
  method: { method: 'iec60287.steady', parameters: { ks: 1, kp: 1 } },
});
const saved = (parts: Parts) => ({ inputs: parts, inputs_sha256: inputsDigest(parts) });

test('same archived inputs are unchanged despite source-note updates and object order', () => {
  const a = inputs();
  const b = inputs();
  b.cable.source = '新来源说明';
  b.method.parameters = { kp: 1, ks: 1 };
  const diff = compareSavedRatingInputs(saved(a), saved(b));
  assert.deepEqual(diff.input_changes, []);
  assert.match(diff.comparison_context, /摘要一致/);
});
test('physical changes retain precision, units, and distinct circuit loading', () => {
  const a = inputs();
  const b = inputs();
  b.conditions.soil_thermal_resistivity = 1.20001;
  b.conditions.system_voltage_v = null;
  b.conditions.currents_a[1] = 280;
  b.installation.bonding = 'single_point';
  const diff = compareSavedRatingInputs(saved(a), saved(b));
  assert.deepEqual(diff.input_changes, [
    { label: '护套接地', before: '两端接地', after: '单点接地' },
    { label: '土壤热阻率', before: '1.2 K·m/W', after: '1.20001 K·m/W' },
    { label: '系统线电压', before: '15 kV', after: '未填' },
    { label: '第 2 回负荷电流', before: '270 A', after: '280 A' },
  ]);
  assert.match(diff.comparison_context, /不能.*归因/);
});
test('identically named revised cable is visible and not called causal', () => {
  const a = inputs();
  const b = inputs();
  b.cable.content_sha256 = 'revised';
  const diff = compareSavedRatingInputs(saved(a), saved(b));
  assert.equal(diff.input_changes.length, 1);
  assert.notEqual(diff.input_changes[0].before, diff.input_changes[0].after);
  assert.match(diff.comparison_context, /不证明/);
});
test('unlisted override and mismatched hashes are disclosed without copying private values', () => {
  const a = inputs();
  const b = inputs();
  b.method.parameters = { ...b.method.parameters, future_override: { internal: 'not-for-display' } };
  b.conditions.ambient_temperature_c = 30;
  const diff = compareSavedRatingInputs(saved(a), saved(b));
  assert.equal(diff.input_changes.length, 1);
  assert.match(diff.comparison_context, /未能逐项解释/);
  assert.doesNotMatch(JSON.stringify(diff), /not-for-display/);
  assert.match(compareSavedRatingInputs(saved(a), { ...saved(a), inputs_sha256: 'mismatch' }).comparison_context, /摘要差异/);
});
