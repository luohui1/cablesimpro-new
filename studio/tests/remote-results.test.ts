import assert from 'node:assert/strict';
import test from 'node:test';
import { exportResponse, parseRemoteReceipt, readRemoteReceipt } from '../ui/remote-results/receipt.ts';
import { parseFemRatingImport } from '../shared/fem-rating-import.ts';

const sha = 'a'.repeat(64);
const artifact = {
  schema_version: 'cablesim.iec60853-emergency/1', scope: 'thermally_isolated_circuit',
  circuit_id: 'circuit/c1', reference_current_a: 1000, initial_current_a: 500,
  initial_to_reference_resistance_ratio: 0.95, steady_joule_rise_k: 50,
  rated_response: [{ time_s: 0, rise_k: 0 }, { time_s: 600, rise_k: 18 }, { time_s: 3600, rise_k: 50 }],
  response_source: 'sealed fixture', source: 'local workflow fixture',
};
function fixture() {
  return {
    task_id: 'task-fixture', external_id: '6789',
    result: { run_id: 'run-fixture', plugin_id: 'cablesim.simulation', plugin_version: '1.0.0', capability: 'thermal-step-response',
      method_version: '1', request_sha256: sha, environment: { remote_execution: {
        backend: 'slurm', plan_sha256: sha, runtime_sha256: sha, result_sha256: sha, job_id: '6789',
      } }, cases: [{ case_id: 'case-1', status: 'succeeded',
        results: [{ key: 'steady_rise', entity: 'circuit/c1', value: 50, unit: 'K', status: 'available' }],
        artifacts: { 'x-cablesim.emergency-input': structuredClone(artifact) },
        artifact_digests: { 'x-cablesim.emergency-input': sha },
      }],
    },
  };
}
test('opens actual task-export structure and carries unverified lineage through FEM extraction', async () => {
  const raw = JSON.stringify(fixture());
  const { receipt, fileDigest } = await readRemoteReceipt(new Blob([raw]));
  assert.match(fileDigest, /^[\da-f]{64}$/);
  assert.equal(receipt.cases[0].scalars[0].value, 50);
  assert.equal(receipt.cases[0].fem?.periodic, true);
  const json = exportResponse(receipt, receipt.cases[0])!;
  assert.equal(JSON.parse(json).source_receipt.unverified_local_receipt, true);
  assert.equal(parseFemRatingImport(json, 'periodic').periodic_response.at(-1)?.rise_k, 50);
});
test('distinguishes short windows from valid periodic response without inventing a steady endpoint', () => {
  const f = fixture(); f.result.cases[0].artifacts['x-cablesim.emergency-input'].rated_response.pop();
  const result = parseRemoteReceipt(JSON.stringify(f));
  assert.equal(result.cases[0].fem?.periodic, false);
  assert.match(result.cases[0].fem?.periodicNote ?? '', /不外推/);
});
test('disallows source mismatches, forged structural shortcuts, and extraction from unsuccessful cases', () => {
  const f = fixture(); f.result.cases[0].status = 'failed';
  assert.equal(parseRemoteReceipt(JSON.stringify(f)).cases[0].fem, undefined);
  const local = fixture(); local.result.environment.remote_execution.backend = 'local';
  assert.throws(() => parseRemoteReceipt(JSON.stringify(local)), /Slurm/);
  const duplicate = fixture(); duplicate.result.cases.push(structuredClone(duplicate.result.cases[0]));
  assert.throws(() => parseRemoteReceipt(JSON.stringify(duplicate)), /重复/);
  const mismatch = fixture(); mismatch.external_id = '999';
  assert.throws(() => parseRemoteReceipt(JSON.stringify(mismatch)), /不一致/);
  const unknown = fixture(); unknown.result.cases[0].artifact_digests['x-cablesim.emergency-input'] = '';
  const r = parseRemoteReceipt(JSON.stringify(unknown)); assert.equal(exportResponse(r, r.cases[0]), null);
});
test('validates array result digests only against listed cases', () => {
  const f = fixture();
  const remote = f.result.environment.remote_execution;
  Object.assign(remote, { result_sha256: undefined, result_sha256_by_case: { 'case-1': sha } });
  assert.equal(parseRemoteReceipt(JSON.stringify(f)).array, true);
  Object.assign(remote, { result_sha256_by_case: { 'case-1': sha, 'foreign': sha } });
  assert.throws(() => parseRemoteReceipt(JSON.stringify(f)), /不属于/);
});
