import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseLegacyHistory } from '../ui/legacy/legacy-history.ts';

const valid = {
  schema: 'cablesim.studio.legacy-history-view/1',
  native_studio_import: false,
  table: 'study_runs',
  database_sha256: 'a'.repeat(64),
  total: 1,
  offset: 0,
  records: [{ id: 'legacy-run-001', status: 'succeeded', output: '<script>no HTML rendering</script>' }],
};

test('old history preserves provenance and the raw record without migration claims', () => {
  const page = parseLegacyHistory(JSON.stringify(valid));
  assert.equal(page.database_sha256, 'a'.repeat(64));
  assert.deepEqual(page.records, valid.records);
});

test('rejects unrecognized or masquerading exports and duplicate record identities', () => {
  for (const bad of [{ table: 'constructor' }, { database_sha256: 'edited' }, { native_studio_import: true },
    { records: [valid.records[0], valid.records[0]], total: 2 }, { records: [{ id: '' }] }]) {
    assert.throws(() => parseLegacyHistory(JSON.stringify({ ...valid, ...bad })));
  }
});
