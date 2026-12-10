import assert from 'node:assert/strict';
import test from 'node:test';
import { parseFemRatingImport, readFemRatingFile } from '../shared/fem-rating-import.ts';

const key = 'x-cablesim.emergency-input';
const artifact = {
  schema_version: 'cablesim.iec60853-emergency/1',
  scope: 'thermally_isolated_circuit',
  circuit_id: '一号回路',
  reference_current_a: 450,
  initial_current_a: 0,
  initial_to_reference_resistance_ratio: 0.9,
  steady_joule_rise_k: 30,
  rated_response: [{ time_s: 60, rise_k: 10 }, { time_s: 360, rise_k: 30 }],
  response_source: '试验热响应',
  source: '工况记录',
};

test('current downloads and known older copy/paste containers import the same points', () => {
  for (const envelope of [artifact, { [key]: artifact }, { artifacts: { [key]: artifact } }, { emergency_input: artifact }]) {
    const parsed = parseFemRatingImport('\uFEFF' + JSON.stringify(envelope), 'periodic');
    assert.equal(parsed.circuit_id, artifact.circuit_id);
    assert.deepEqual(parsed.periodic_response, [{ time_s: 0, rise_k: 0 }, ...artifact.rated_response]);
  }
});

test('an explicit initial origin is normalized once, without changing observed data', () => {
  const withOrigin = { ...artifact, rated_response: [{ time_s: 0, rise_k: 0 }, ...artifact.rated_response] };
  const result = parseFemRatingImport(JSON.stringify(withOrigin), 'emergency');
  assert.deepEqual(result.rated_response, artifact.rated_response);
  assert.deepEqual(result.periodic_response, withOrigin.rated_response);
});

test('a transient tail is accepted for emergency but refused for periodic', () => {
  const transient = JSON.stringify({ ...artifact, rated_response: [artifact.rated_response[0]] });
  assert.equal(parseFemRatingImport(transient, 'emergency').rated_response.length, 1);
  assert.throws(() => parseFemRatingImport(transient, 'periodic'), /末点尚未达到/);
});

test('invalid envelopes, source data and non-increasing time fail explicitly', () => {
  for (const value of [null, [], { ...artifact, scope: 'three_circuits' }, { ...artifact, source: ' ' },
    { ...artifact, rated_response: [{ time_s: 10, rise_k: 10 }, { time_s: 10, rise_k: 30 }] }]) {
    assert.throws(() => parseFemRatingImport(JSON.stringify(value), 'emergency'));
  }
});

test('UTF-8 and Windows UTF-16 BOM files preserve text; oversize import fails', async () => {
  const json = JSON.stringify(artifact);
  const windows = new Blob([Buffer.from('\uFEFF' + json, 'utf16le')]);
  assert.equal(await readFemRatingFile(windows), json);
  assert.equal(await readFemRatingFile(new Blob([json])), json);
  await assert.rejects(() => readFemRatingFile(new Blob([new Uint8Array(5 * 1024 * 1024 + 1)])), /5 MiB/);
});
