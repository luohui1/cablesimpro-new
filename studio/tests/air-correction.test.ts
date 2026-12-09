import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../host/server.ts';
import { digest } from '../host/store.ts';
import type { CorrectionPending, Gb50217Correction } from '../shared/model-types.ts';
import type { LibraryEntry, ProjectView } from '../shared/types.ts';

test('GB 50217 air alternatives save original inputs and sealed factors, not calculated baselines', { timeout: 120_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'cs-air-correction-'));
  let app = createApp({ home, runtime: null });
  async function listen() {
    await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve));
    const address = app.server.address();
    assert.ok(address && typeof address === 'object');
    return 'http://127.0.0.1:' + address.port;
  }
  let base = await listen();
  async function op<T>(id: string, params: object, status = 200): Promise<T> {
    const res = await fetch(base + '/api/ops/' + id, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params),
    });
    const answer = await res.json();
    assert.equal(res.status, status, JSON.stringify(answer));
    return answer as T;
  }
  try {
    // Explicit synthetic model only for D.0.7; do not add unstated real manufacturer ratings to the shipped library.
    const bundled = await app.studio.core.call<LibraryEntry[]>('library.bundled');
    const outdoor = structuredClone(bundled.find(entry => entry.id === 'huayuan.yjv22-15kv-95')!);
    const outdoorCable = outdoor.payload.cable_type as {
      rating: { u: number; u0: number; um: number };
    };
    Object.assign(outdoorCable.rating, { u: 1000, u0: 600, um: 1200 });
    outdoor.id = 'fixture.outdoor-95';
    outdoor.name = '户外无遮阳合成机制型号（非产品数据）';
    outdoor.family = '户外功能验证专用';
    outdoor.state = 'demo';
    outdoor.source = '仅验证同温度下乘法；不是厂家证明或实测数据。';
    outdoor.content_sha256 = digest(outdoor.payload);
    Object.assign(outdoor.summary, { area_mm2: 95, u0_v: 600, u_v: 1000 });
    app.studio.library.seed([...bundled, outdoor], '合成试验');

    const view = await op<ProjectView>('project.create', { name: '桥架功能试算（非工程额定值）', model_id: 'huayuan.yjv22-15kv-240' });
    const project = view.meta.id;
    const rec = { project, baseline_current_a: 400, baseline_ambient_c: 40,
      baseline_source: '试验合成原件 <script>bad()</script>', baseline_sha256: 'b'.repeat(64), baseline_page: 4, ambient_c: 40,
      voltage_v: 10000, frequency_hz: 50, arrangement: 'ladder', count_per_layer: 7, layer_count: 2, vertical_center_spacing_m: .20,
      layout_source: '合成机制布局：自然通风，无日照或强制风冷', expected_inputs_sha256: view.inputs_sha256 };
    const pending = await op<CorrectionPending>('correction.gb50217_air', rec);
    assert.ok(pending.needs_confirmation && pending.confirmation_sha256);
    assert.ok(!('corrected_current_a' in pending));
    assert.deepEqual(await op('correction.list', { project }), []);
    assert.equal((await op<{ error: { code: string } }>('correction.gb50217_air',
      { ...rec, baseline_current_a: 401, confirmed: true, confirmation_sha256: pending.confirmation_sha256 }, 409)).error.code, 'CORRECTION_STALE_INPUTS');
    const calculate = async (row: object) => {
      const check = await op<CorrectionPending>('correction.gb50217_air', row);
      return op<Gb50217Correction>('correction.gb50217_air', { ...row, confirmed: true, confirmation_sha256: check.confirmation_sha256 });
    };
    const data = await calculate(rec);
    assert.equal(data.corrected_current_a, 260);
    assert.equal(data.baseline.depth_m, null);
    const snapshot = data.request.cases[0].input as { sections: { placements: { x: number }[], enclosures: unknown[] }[] };
    assert.equal(snapshot.sections[0].placements.length, 14);
    assert.equal(snapshot.sections[0].enclosures.length, 2);
    const diameter = snapshot.sections[0].placements[1].x;
    for (const [arrangement, count, temp, pitch, amps, clause] of [
      ['single', 1, 30, undefined, 436, 'D.0.1'], ['group', 3, 30, 2 * diameter, 427.28, 'D.0.5'], ['tray', 7, 40, undefined, 280, 'D.0.6'],
    ] as const) {
      const ans = await calculate({ ...rec, arrangement, count_per_layer: count, layer_count: 1, ambient_c: temp,
        horizontal_center_spacing_m: pitch, vertical_center_spacing_m: undefined });
      assert.ok(Math.abs(ans.corrected_current_a - amps) < 1e-8);
      assert.equal(ans.coefficients.at(-1)?.clause, clause);
    }
    assert.ok(!app.studio.agentOperations().some(x => x.id === 'correction.gb50217_air'));

    const other = await op<ProjectView>('project.create', { name: '户外同温度校正试算', model_id: outdoor.id });
    const d07 = await calculate({ ...rec, arrangement: 'outdoor', project: other.meta.id, expected_inputs_sha256: other.inputs_sha256,
      voltage_v: 1000, count_per_layer: 1, layer_count: 1, vertical_center_spacing_m: undefined, ambient_c: 30, baseline_ambient_c: 30,
      layout_source: '合成输入：户外明敷无遮阳及自然通风，无量化辐照' });
    assert.equal(d07.corrected_current_a, 360);
    assert.deepEqual(d07.coefficients.map(x => x.clause), ['D.0.7']);

    await app.close();
    app = createApp({ home, runtime: null });
    base = await listen();
    assert.deepEqual(await op('correction.get', { project, correction: data.id }), data);
    const listing = await op<{ arrangement: string }[]>('correction.list', { project });
    assert.deepEqual(new Set(listing.map(x => x.arrangement)), new Set(['single', 'group', 'ladder', 'tray']));
    const report = await op<{ filename: string; html: string }>('correction.export', { project, correction: data.id });
    assert.match(report.html, /260/);
    assert.match(report.html, /D\.0\.6/);
    assert.match(report.html, /&lt;script&gt;/);
    assert.doesNotMatch(report.html, /<script>/);
  } finally {
    await app.close();
    rmSync(home, { force: true, recursive: true });
  }
});
