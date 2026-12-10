import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { unzipSync } from 'fflate';
import type { ProjectView, RunRecord } from '../shared/types.ts';
import { createApp } from '../host/server.ts';

test('actual IEC saved run exports PDF, formula-safe tabular data and verified ZIP without recomputing', { timeout: 100_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'cable-calculation-formats-'));
  const app = createApp({ home, runtime: null });
  try {
    await new Promise<void>(done => app.server.listen(0, '127.0.0.1', done));
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    async function op<T>(id: string, body: object, status = 200): Promise<T> {
      const response = await fetch(base + '/api/ops/' + id, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const json = await response.json();
      assert.equal(response.status, status, JSON.stringify(json).slice(0, 1200));
      return json as T;
    }
    const model = 'system.yjq02-110kv-800';
    const name = '=FORMULA_ATTEMPT()';
    const { meta } = await op<ProjectView>('project.create', { name, model_id: model });
    const project = meta.id;
    await op('conditions.set', { project, current_a: 600 });
    const run = await op<RunRecord>('run.rate', { project });
    const ampacity = run.summary?.ampacity?.value_a;
    assert.equal(run.status, 'succeeded');
    assert.ok(ampacity && Number.isFinite(ampacity));
    const binding = { project, run: run.id };
    const html = await op<{ url: string }>('report.export', binding);
    const original = await fetch(base + html.url);
    const preview = await original.text();
    assert.match(preview, new RegExp(run.request_sha256));
    assert.match(preview, /未审核、未签发/);
    assert.match(preview, /保存负荷下最高导体温度/);
    assert.match(preview, /aria-label="保存负荷：导体温度与温限"/);
    assert.match(preview, /aria-label="保存负荷：损耗组分"/);
    assert.match(preview, /aria-label="保存负荷：热阻组分"/);
    assert.doesNotMatch(preview, /NaN|<script/);

    // A later edit must not affect the exported record, or add another calculation.
    await op('conditions.set', { project, current_a: 410 });
    await op('report.download', { ...binding, format: 'html' }, 422);
    const metadata = { organization: 'Design Review Lab', revision: 'DRAFT-R3', document_number: 'CSP-REVIEW-100' };
    await op('report.download', { ...binding, format: 'pdf', metadata: { organization: 'x'.repeat(121) } }, 422);
    const zip = await op<{ filename: string; mime: string; content_base64: string }>('report.download', { ...binding, format: 'zip', metadata });
    assert.equal(zip.mime, 'application/zip');
    const files = unzipSync(Buffer.from(zip.content_base64, 'base64'));
    const manifest = JSON.parse(Buffer.from(files['manifest.json']).toString('utf8'));
    assert.deepEqual(manifest.pdf_draft_metadata, metadata);
    assert.equal(manifest.inputs_sha256, run.inputs_sha256);
    assert.equal(manifest.request_sha256, run.request_sha256);
    for (const file of manifest.files as { path: string; bytes: number; sha256: string }[]) {
      assert.equal(files[file.path].length, file.bytes);
      assert.equal(createHash('sha256').update(files[file.path]).digest('hex'), file.sha256);
    }
    assert.deepEqual(JSON.parse(Buffer.from(files['record.json']).toString('utf8')), run);
    const csv = Buffer.from(files['calculation.csv']);
    assert.deepEqual([...csv.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    assert.match(csv.toString('utf8'), /'=FORMULA_ATTEMPT\(\)/);
    assert.ok(csv.toString('utf8').includes(String(ampacity)));
    const pdf = Buffer.from(files['calculation.pdf']);
    assert.equal(pdf.subarray(0, 5).toString('ascii'), '%PDF-');
    const xlsx = join(home, 'calculation.xlsx');
    writeFileSync(xlsx, files['calculation.xlsx']);
    writeFileSync(join(home, 'calculation.pdf'), pdf);
    const check = spawnSync(process.env.CABLE_STUDIO_PYTHON || 'python', ['-c', `
from openpyxl import load_workbook
from pypdf import PdfReader
import sys
w=load_workbook(sys.argv[1]); s=w.active
assert any(c.value=='=FORMULA_ATTEMPT()' and c.data_type=='s' for r in s for c in r)
assert any(abs(c.value-float(sys.argv[2]))<1e-9 for r in s for c in r if c.data_type=='n' and isinstance(c.value,(int,float)))
pdf=PdfReader(sys.argv[3])
first=pdf.pages[0].extract_text()
for phrase in ['918.6 A', '51.3 °C', '对应温限', '地表温度', '未签发']:
    assert phrase in first, (phrase, first)
text=' '.join(p.extract_text() for p in pdf.pages)
for phrase in ['敷设位置与外包络', '导体温度与温限', '损耗组分', '热阻组分', '本记录未发布土壤温度场']:
    assert phrase in text, phrase
assert sys.argv[4] in text, text[:800]
for phrase in ['Design Review Lab', 'DRAFT-R3', 'CSP-REVIEW-100', '未签发', '签核', '结构层', '敷设', '计算书草案']:
    assert phrase in text, phrase
assert '410 A' not in text
assert len(PdfReader(sys.argv[3]).pages)>=4
`, xlsx, String(ampacity), join(home, 'calculation.pdf'), run.id], { encoding: 'utf8' });
    assert.equal(check.status, 0, check.stderr);
    const newest = await fetch(base + '/api/projects/' + project).then(r => r.json()) as ProjectView;
    assert.equal(newest.runs.length, 1);
    assert.equal(newest.runs[0].id, run.id);

    const recordPath = join(home, 'projects', project, 'runs', run.id, 'record.json');
    const savedBytes = readFileSync(recordPath);
    try {
      writeFileSync(recordPath, JSON.stringify({ ...run, inputs: { ...run.inputs,
        conditions: { ...run.inputs.conditions, currents_a: [410] } } }));
      const mismatch = await op<{ error: { code: string } }>('report.download', { ...binding, format: 'pdf' }, 409);
      assert.equal(mismatch.error.code, 'REPORT_TRACE_MISMATCH');
    } finally { writeFileSync(recordPath, savedBytes); }
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});
