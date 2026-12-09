import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import test from 'node:test';
import { createApp } from '../host/server.ts';
import type { ProjectView, RunRecord, SpecificationReport } from '../shared/types.ts';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

test('selected delivery zip copies persisted outputs and exact source bytes, with no regeneration or publication', { timeout: 90_000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), 'cablesim-delivery-test-'));
  const app = createApp({ home, runtime: null });
  await new Promise<void>(ok => app.server.listen(0, '127.0.0.1', ok));
  const addr = app.server.address();
  assert.ok(addr && typeof addr !== 'string');
  const base = `http://127.0.0.1:${addr.port}`;
  const post = (url: string, body: unknown, origin?: string) => fetch(base + url, { method: 'POST',
    headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) }, body: JSON.stringify(body) });
  const op = async <T>(name: string, args: unknown): Promise<T> => {
    const resp = await post('/api/ops/' + name, args);
    const data = await resp.json() as T;
    assert.ok(resp.ok, JSON.stringify(data));
    return data;
  };
  const archive = (items: unknown, origin?: string) => post('/api/deliveries/archive', { items }, origin);
  try {
    const spec = 'huayuan.yjv22-15kv-240';
    const projectView = await op<ProjectView>('project.create', { name: '交付包验证', model_id: spec });
    const project = projectView.meta.id;
    const run = await op<RunRecord>('run.rate', { project });
    const a = { kind: 'calculation', project, run: run.id };
    assert.equal((await archive([a])).status, 404, 'a run is not an existing HTML export');
    const report = await op<{ path: string }>('report.export', { project, run: run.id });
    const reportHtml = await readFile(report.path, 'utf8');
    assert.match(reportHtml, /型号输入声明尺寸，不是实测尺寸或精确制造截面/);
    assert.match(reportHtml, /敷设位置与外包络示意/);
    const sheet = await op<SpecificationReport>('library.export', { spec, version: 1 });
    const b = { kind: 'specification', document: sheet.id };
    const before = await (await fetch(base + '/api/delivery-index')).json();
    const version = (await app.studio.view(project)).meta.revision;

    const response = await archive([a, b]);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/zip');
    assert.equal(response.headers.get('content-disposition'), 'attachment; filename="cablesim-deliveries.zip"');
    const zip = unzipSync(new Uint8Array(await response.arrayBuffer()));
    const calc = `calculations/${project}/${run.id}`;
    const doc = `specifications/${sheet.id}`;
    const paths = {
      [calc + '/calculation.html']: report.path,
      [calc + '/record.json']: join(home, 'projects', project, 'runs', run.id, 'record.json'),
      [doc + '/specification.pdf']: join(home, doc, 'specification.pdf'),
      [doc + '/snapshot.json']: join(home, doc, 'snapshot.json'),
      [doc + '/record.json']: join(home, doc, 'record.json'),
    };
    assert.deepEqual(Object.keys(zip).sort(), ['manifest.json', ...Object.keys(paths)].sort());
    for (const [entry, path] of Object.entries(paths)) assert.deepEqual(Buffer.from(zip[entry]), await readFile(path));
    const manifest = JSON.parse(Buffer.from(zip['manifest.json']).toString());
    assert.equal(manifest.schema, 'cablesim.studio.delivery-archive/1');
    assert.equal(manifest.entries[0].inputs_sha256, run.inputs_sha256);
    assert.equal(manifest.entries[1].review, sheet.review);
    for (const file of manifest.entries.flatMap((entry: { files: unknown[] }) => entry.files)) assert.equal(file.sha256, sha(zip[file.path]));
    assert.deepEqual(await (await fetch(base + '/api/delivery-index')).json(), before);
    assert.equal((await app.studio.view(project)).meta.revision, version);

    for (const items of [[], [a, a], Array(21).fill(a), [{ ...a, run: '../outside' }], [{ ...a, path: 'input.html' }]]) {
      const invalid = await archive(items);
      assert.equal(invalid.status, 400);
      assert.equal((await invalid.json()).error.code, 'ARCHIVE_SELECTION_INVALID');
    }
    assert.equal((await archive([a], 'https://outside.example')).status, 403);
    const runSnapshot = paths[calc + '/record.json'];
    const originalRun = await readFile(runSnapshot);
    const altered = JSON.parse(originalRun.toString());
    altered.inputs.conditions.currents_a = [90000];
    await writeFile(runSnapshot, JSON.stringify(altered));
    assert.equal((await archive([a])).status, 409, 'frozen run digest checked against included bytes');
    await writeFile(runSnapshot, originalRun);
    const specSnapshot = paths[doc + '/snapshot.json'];
    const originalSpec = await readFile(specSnapshot);
    await writeFile(specSnapshot, Buffer.concat([originalSpec, Buffer.from(' ')]));
    assert.equal((await archive([b])).status, 409, 'specification snapshot hash checked against included bytes');
    await writeFile(specSnapshot, originalSpec);
    const html = paths[calc + '/calculation.html'];
    await truncate(html, 33 * 1024 * 1024);
    assert.equal((await archive([a, b])).status, 413);
    await rm(html);
    await symlink(paths[doc + '/snapshot.json'], html);
    assert.equal((await archive([a, b])).status, 404, 'archive never follows links standing in for saved files');
  } finally {
    await app.close();
    await rm(home, { recursive: true, force: true });
  }
});
