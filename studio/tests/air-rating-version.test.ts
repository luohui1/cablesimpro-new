import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { airOperatingSupported, type AirRatingRecord } from '../shared/rating-print-report.ts';
import { ratingOperations } from '../host/rating-operations.ts';
import type { Studio } from '../host/operations.ts';

test('historical air scan refuses a changed model before requesting a plugin run', async () => {
  const home = mkdtempSync(join(tmpdir(), 'air-version-'));
  let queries = 0;
  try {
    const studio = {
      home,
      library: { ratingEntry: () => ({ content_sha256: 'a'.repeat(64) }) },
      core: { call: async () => {
        queries += 1;
        return {
          case: { status: 'succeeded', artifacts: { 'x-cablesim.iec60287-air-rating': { rating: { ampacity_a: 300 } } } },
        };
      } },
    } as unknown as Studio;
    const run = ratingOperations(studio).find(op => op.id === 'air-rating.run')!;
    await assert.rejects(
      () => run.execute({ model_id: 'fixture', expected_model_sha256: 'b'.repeat(64) }, { by: 'human' }),
      /当前型号与历史记录的内容摘要不一致/,
    );
    assert.equal(queries, 0);
    await run.execute({ model_id: 'fixture', expected_model_sha256: 'a'.repeat(64) }, { by: 'human' });
    assert.equal(queries, 1);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});


test('air operating temperature is hidden for legacy and mixed-version records', () => {
  const supports = (payload: string, run?: string) => airOperatingSupported({
    run: { method_version: run }, result: { method_version: payload } as AirRatingRecord['result'],
  });
  assert.equal(supports('1.0.0', '1.0.0'), false);
  assert.equal(supports('1.0.1', '1.0.0'), false);
  assert.equal(supports('1.0.1', '1.0.1'), true);
  assert.equal(supports('', undefined), false);
});
