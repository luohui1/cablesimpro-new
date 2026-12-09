import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../host/server.ts';
import type { DuctGridInput, DuctGridPreview } from '../shared/duct-grid.ts';
import type { ProjectView } from '../shared/types.ts';

test('custom grid previews saved three-core geometry and never mutates or solves', { timeout: 60_000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), 'cablesim-duct-grid-'));
  const app = createApp({ home, runtime: null });
  await new Promise<void>(ok => app.server.listen(0, '127.0.0.1', ok));
  const address = app.server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const created = await app.studio.invoke('project.create', { name: '排管预览验收', model_id: 'huayuan.yjv22-15kv-240' }, { by: 'human' }) as ProjectView;
    const single = await app.studio.invoke('project.create', { name: '单芯拒绝', model_id: 'system.cu-xlpe-al-400' }, { by: 'human' }) as ProjectView;
    const call = (body: unknown, id = created.meta.id) => fetch(`${base}/api/projects/${id}/duct-grid-preview`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const input: DuctGridInput = { rows: 2, columns: 4, occupied: [7, 0], pitch_mm: 250, depth_mm: 1200, inner_mm: 130, outer_mm: 160 };
    // The API follows saved inputs, independent of the live Studio preview/cache/kernel.
    const core = app.studio.core;
    const restore = core.call;
    core.call = () => { throw new Error('Geometry-only preview reached the kernel'); };
    try {
      const resp = await call(input);
      assert.equal(resp.status, 200);
      const data = await resp.json() as DuctGridPreview;
      assert.equal(data.scope, 'geometry_only');
      assert.equal(data.cable_mm, created.parts.cable.summary.outer_diameter_m * 1000);
      assert.equal(data.cable_name, created.parts.cable.name);
      assert.equal(data.cells.length, 8);
      assert.deepEqual(data.occupied, [0, 7]);
      assert.deepEqual(data.cells[0], { index: 0, row: 0, column: 0, x_mm: -375, z_mm: -1075, circuit: 1 });
      assert.deepEqual(data.cells[7], { index: 7, row: 1, column: 3, x_mm: 375, z_mm: -1325, circuit: 2 });
      assert.equal(data.cells.filter(cell => cell.circuit === null).length, 6);

      const exact = await call({ ...input, depth_mm: 205, pitch_mm: 250 });
      assert.equal(exact.status, 200, 'top pipe tangent to grade');
      for (const [patch, code, status = 422] of [
        [{ rows: 7 }, 'DUCT_GRID_COUNT_INVALID'],
        [{ occupied: [] }, 'DUCT_GRID_OCCUPIED_INVALID'],
        [{ occupied: [0, 0] }, 'DUCT_GRID_OCCUPIED_INVALID'],
        [{ occupied: [0, 8] }, 'DUCT_GRID_OCCUPIED_INVALID'],
        [{ occupied: ['0'] }, 'DUCT_GRID_OCCUPIED_INVALID'],
        [{ pitch_mm: 159.99 }, 'DUCT_GRID_PITCH_INVALID'],
        [{ pitch_mm: '250' }, 'DUCT_GRID_DIMENSION_INVALID'],
        [{ depth_mm: 204.99 }, 'DUCT_GRID_DEPTH_INVALID'],
        [{ depth_mm: 100001 }, 'DUCT_GRID_DIMENSION_INVALID'],
        [{ inner_mm: 160 }, 'DUCT_GRID_PIPE_WALL_INVALID'],
        [{ inner_mm: data.cable_mm }, 'DUCT_GRID_CABLE_CLEARANCE'],
        [{ cable_mm: 1 }, 'DUCT_GRID_REQUEST_INVALID', 400],
      ] as const) {
        const rejected = await call({ ...input, ...patch });
        assert.equal(rejected.status, status, JSON.stringify(patch));
        assert.equal((await rejected.json()).error.code, code);
      }
      assert.equal((await call(input, single.meta.id)).status, 422);
      assert.equal(app.studio.store.meta(created.meta.id).revision, created.meta.revision);
      assert.deepEqual(app.studio.store.parts(created.meta.id), created.parts);
      assert.equal(app.studio.store.runs(created.meta.id).length, 0);
    } finally { core.call = restore; }
  } finally {
    await app.close();
    await rm(home, { recursive: true, force: true });
  }
});
