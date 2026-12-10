import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  assertFormalSource, formalPreview, formalExport, formalFilename,
} from '../src/api/formal-deliveries.ts';
import { publishedTypeStudies, teachingParameterSources, verifyPublishedTypeRun } from './published-type-inputs.mjs';

const zero = '0'.repeat(64);
const one = '1'.repeat(64);
const two = '2'.repeat(64);
const request = () => ({
  kind: 'calculation',
  source: { workspace_id: 'saved-engineering-workspace', expected_revision: 3,
    runs: [{run_id: 'complete-saved-run', input_digest: one, output_digest: two}] },
  document: {organization: '测试工程单位', number: 'ENGINEERING-001', revision: 'A',
    header: '原样数据', footer: '完整追溯'},
});
const model = () => ({
  kind: 'calculation', model_digest: zero, source_digest: two,
  title: '计算书', sections: [{role: 'body', heading: '工程值', table_ids: []}],
  signatures: [{role: 'design', label: '设计', name: null, date: null}],
  sources: {'run:complete-saved-run': {kind: 'run', payload_digest: one}},
});
const response = (body, status = 200, headers = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', ...headers },
  });

test('正式交付必须固定当前型号摘要或完整保存运行，不能临时补数', () => {
  assert.doesNotThrow(() => assertFormalSource(request()));
  assert.doesNotThrow(() => assertFormalSource({...request(), kind: 'research_report'}));
  assert.doesNotThrow(() => assertFormalSource({...request(), kind: 'rating_table'}));
  assert.throws(() => assertFormalSource({...request(), source: {...request().source, expected_revision: -1}}));
  assert.throws(() => assertFormalSource({...request(), source: {...request().source, runs: [{run_id:'r', input_digest:'bad', output_digest:two}]}}));
  assert.throws(() => assertFormalSource({...request(), kind: 'specification'}));
  const spec = {kind:'specification',source:{workspace_id:'saved-type',expected_revision:4,specification_digest:one},
    document: request().document};
  assert.doesNotThrow(() => assertFormalSource(spec));
  assert.throws(() => assertFormalSource({...spec, source: {...spec.source, runs: request().source.runs}}));
  assert.throws(() => assertFormalSource({...spec, document: {...spec.document, organization: ''}}));
});

test('预览只接受可验证摘要，且不允许回传未经授权的完整来源', async (t) => {
  const previous = globalThis.fetch;
  t.after(() => {globalThis.fetch = previous;});
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push([url, JSON.parse(init.body)]);
    return response(model());
  };
  const preview = await formalPreview(request());
  assert.equal(preview.model_digest, zero);
  assert.deepEqual(seen, [['/api/formal-deliveries/preview', request()]]);
  globalThis.fetch = async () => response({...model(), sources: {source: {payload: {secret:'must not leak'}}}});
  await assert.rejects(() => formalPreview(request()), /未授权/);
  globalThis.fetch = async () => response({detail: {code:'FORMAL_SOURCE_CHANGED',message:'来源版本变化'}}, 409);
  await assert.rejects(() => formalPreview(request()), /来源版本变化/);
});

test('下载只接受同一预览摘要、同一来源和确切文件字节 SHA256', async (t) => {
  const previous = globalThis.fetch;
  t.after(() => {globalThis.fetch = previous;});
  const pdf = '%PDF-1.7\\nverified';
  const fileHash = createHash('sha256').update(pdf).digest('hex');
  const headers = {
    'X-Delivery-Model-SHA256': zero,
    'X-Delivery-Source-SHA256': two,
    'X-Artifact-SHA256': fileHash,
    'Cache-Control': 'no-store',
  };
  const outgoing = [];
  globalThis.fetch = async (url, init) => {
    outgoing.push([url, JSON.parse(init.body)]);
    return new Response(pdf, {status:200, headers});
  };
  const result = await formalExport(request(), model(), 'pdf');
  assert.equal(result.type, 'application/pdf');
  assert.equal(await result.text(), pdf);
  assert.equal(outgoing[0][0], '/api/formal-deliveries/export');
  assert.equal(outgoing[0][1].expected_model_digest, zero);
  assert.equal(outgoing[0][1].source.runs[0].output_digest, two);
  globalThis.fetch = async () => new Response(pdf, {status:200, headers: {...headers, 'X-Artifact-SHA256': one}});
  await assert.rejects(() => formalExport(request(), model(), 'pdf'), /字节摘要/);
  globalThis.fetch = async () => new Response(pdf, {status:200, headers: {...headers, 'X-Delivery-Source-SHA256': one}});
  await assert.rejects(() => formalExport(request(), model(), 'pdf'), /来源不一致/);
  globalThis.fetch = async () => response({detail: {message:'预览后的来源已经变化'}}, 409);
  await assert.rejects(() => formalExport(request(), model(), 'pdf'), /已经变化/);
});

test('文件名使用用户提供的编号但拒绝路径字符', () => {
  assert.equal(formalFilename({...request(),document:{...request().document,number:'规格/A:*001'}}, 'xlsx'), '规格_A__001-calculation.xlsx');
});

// Contract fixtures only: no publication, approval or calculation is created.
function publishedInputs() {
  const workspace = { id: 'published-design', revision: 7 };
  const studies = [
    ['electrical', 'cablesim.type-electrical', 'electrical', { temperature_k: 363.15,
      sources: { temperature_k: '工程师在方法参数中填写；未经批准' } }],
    ['short_circuit', 'cablesim.type-electrical', 'short-circuit', { duration_s: 1,
      sources: { duration_s: '工程师在方法参数中填写；未经批准' } }],
    ['rating', 'cablesim.iec60287', 'steady-rating', { source: '规格书教学设计条件', ks: 1 }],
  ].map(([channel, plugin_id, capability, parameters]) => ({
    id: channel + '-study', revision: 2, definition: {
      method: { plugin_id, capability, release_digest: zero, version: '1.0.0' }, parameters,
      input_sources: { '/parameters': { kind: 'user', reference: '工程师录入', reviewed: false } },
      driver: { kind: channel === 'rating' ? 'batch' : 'single', cases: [{ id: 'first' }, { id: 'second' }] },
    },
  }));
  const sources = studies.map(study => ({ channel: study.id.replace('-study', ''), study_id: study.id,
    run_id: study.id + '-run', study_revision: study.revision, workspace_revision: 3,
    input_digest: one, output_digest: two, status: 'succeeded', freshness: 'current', method: structuredClone(study.definition.method) }));
  const publication = { id: 'published-asset', asset_id: 'type/family', version: '1.0.0', status: 'published',
    content_sha256: one, specification_digest: two, workspace_id: workspace.id, source_design: { ...workspace },
    approval: { decision: 'approved', receipt_digest: zero, specification_digest: two,
      workspace_revision: workspace.revision, sources } };
  const runs = sources.map(source => ({ id: source.run_id, workspace: workspace.id, study: source.study_id,
    status: 'succeeded', integrity: 'verified', freshness: 'current', input_digest: one, output_digest: two,
    snapshot: { workspace_id: workspace.id, study_id: source.study_id, workspace_revision: source.workspace_revision,
      study_revision: source.study_revision, definition: structuredClone(studies.find(study => study.id === source.study_id).definition) } }));
  return { previous: structuredClone(publication), publication, workspace, studies, runs };
}

test('初始教学种子必须保留教学来源，不能用非空、空映射或非字符串代替', () => {
  assert.equal(teachingParameterSources({ sources: { temperature_k: '规格书教学设计条件' } }), true);
  for (const sources of [{}, { temperature_k: '' }, { temperature_k: '工程师填写' }, { temperature_k: ['教学'] }]) {
    assert.equal(teachingParameterSources({ sources }), false);
  }
});

test('后续尺寸使用固定发布收据中的研究，保留真实工程师来源与保存运行修订', () => {
  const evidence = publishedInputs();
  // A cloned study with identical values must not win because it appears first.
  evidence.studies.unshift({ ...structuredClone(evidence.studies[0]), id: 'other-study' });
  const selected = publishedTypeStudies(evidence);
  assert.equal(selected.electrical.study.id, 'electrical-study');
  for (const [channel, binding] of Object.entries(selected)) {
    const run = evidence.runs.find(value => value.id === binding.source.run_id);
    assert.deepEqual(verifyPublishedTypeRun(evidence.workspace.id, binding, run), binding.study.definition);
    assert.equal(run.snapshot.workspace_revision, 3); // Published design revision is 7.
    if (channel !== 'rating') assert.equal(teachingParameterSources(run.snapshot.definition.parameters), false);
  }
});

test('固定发布身份、批准摘要、研究修订及唯一来源不可替换', () => {
  for (const mutate of [
    e => { e.publication.content_sha256 = zero; },
    e => { e.publication.specification_digest = zero; },
    e => { e.publication.approval.receipt_digest = one; },
    e => { e.publication.approval.sources[0].study_id = 'other-study'; },
    e => { e.publication.approval.sources.push(e.publication.approval.sources[0]); e.previous = structuredClone(e.publication); },
    e => { e.studies[0].revision++; },
    e => { e.studies[0].id = 'other-study'; },
    e => { e.workspace.revision++; },
  ]) {
    const evidence = publishedInputs(); mutate(evidence);
    assert.throws(() => publishedTypeStudies(evidence));
  }
});

test('参数、来源、工况、作用域或方法发生变化时拒绝使用发布运行', () => {
  for (const mutate of [
    d => { d.parameters.temperature_k++; },
    d => { d.parameters.sources.temperature_k = '另一份看似有效的来源'; },
    d => { d.parameters.cable_type_id = 'other-cable'; },
    d => { d.parameters.basis_references = ['other-basis']; },
    d => { d.input_sources['/parameters'].reviewed = true; },
    d => { d.driver.cases.reverse(); },
    d => { d.method.release_digest = one; },
  ]) {
    const evidence = publishedInputs(), binding = publishedTypeStudies(evidence).electrical;
    mutate(binding.study.definition);
    assert.throws(() => verifyPublishedTypeRun(evidence.workspace.id, binding, evidence.runs[0]), /不一致/);
  }
});

test('另一研究、错摘要、历史或未验证运行即使参数相同也不能通过', () => {
  for (const mutate of [
    r => { r.id = 'other-run'; }, r => { r.study = 'other-study'; }, r => { r.workspace = 'other-workspace'; },
    r => { r.input_digest = zero; }, r => { r.output_digest = zero; },
    r => { r.integrity = 'corrupt'; }, r => { r.freshness = 'historical'; }, r => { r.status = 'failed'; },
    r => { r.snapshot.workspace_revision++; }, r => { r.snapshot.study_revision++; },
    r => { r.snapshot.study_id = 'other-study'; }, r => { r.snapshot.workspace_id = 'other-workspace'; },
  ]) {
    const evidence = publishedInputs(), binding = publishedTypeStudies(evidence).electrical;
    mutate(evidence.runs[0]);
    assert.throws(() => verifyPublishedTypeRun(evidence.workspace.id, binding, evidence.runs[0]));
  }
});
