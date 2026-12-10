import assert from 'node:assert/strict';

const sha256 = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const methods = {
  electrical: ['cablesim.type-electrical', 'electrical'],
  short_circuit: ['cablesim.type-electrical', 'short-circuit'],
  rating: ['cablesim.iec60287', 'steady-rating'],
};

export function teachingParameterSources(parameters) {
  const values = Object.values(parameters?.sources || {});
  return values.length > 0 && values.every(value => typeof value === 'string' && /教学/.test(value));
}

// The first viewport records the real publication. Later viewports must use
// that exact release and its receipt, not another study with similar values.
export function publishedTypeStudies({ previous, publication, workspace, studies }) {
  assert.equal(publication?.status, 'published', '型号必须来自真实已发布版本');
  for (const key of ['id', 'asset_id', 'version', 'content_sha256', 'workspace_id', 'specification_digest']) {
    assert.equal(typeof previous?.[key], 'string', '缺少固定发布身份：' + key);
    assert.ok(previous[key].length > 0, '缺少固定发布身份：' + key);
    assert.equal(publication[key], previous[key], '发布身份发生变化：' + key);
  }
  assert.ok(sha256(publication.content_sha256) && sha256(publication.specification_digest), '发布摘要无效');
  const receipt = publication.approval;
  assert.equal(receipt?.decision, 'approved', '缺少真实发布批准记录');
  assert.ok(sha256(receipt.receipt_digest), '缺少固定批准记录摘要');
  assert.deepEqual(receipt, previous.approval, '发布批准记录发生变化');
  assert.equal(receipt.specification_digest, publication.specification_digest, '批准记录不属于该规格书');
  assert.equal(workspace.id, publication.workspace_id, '发布型号工作区不一致');
  assert.equal(workspace.revision, receipt.workspace_revision, '发布型号修订不一致');
  assert.deepEqual(publication.source_design, { id: workspace.id, revision: workspace.revision }, '发布来源设计不一致');
  return Object.fromEntries(Object.entries(methods).map(([channel, [plugin, capability]]) => {
    const sources = (receipt.sources || []).filter(source => source.channel === channel);
    assert.equal(sources.length, 1, channel + '必须绑定唯一发布运行');
    const source = sources[0];
    for (const key of ['run_id', 'study_id']) assert.ok(typeof source[key] === 'string' && source[key].length > 0, channel + '缺少保存身份：' + key);
    for (const key of ['workspace_revision', 'study_revision']) assert.ok(Number.isInteger(source[key]) && source[key] > 0, channel + '缺少保存修订：' + key);
    assert.ok(sha256(source.input_digest) && sha256(source.output_digest), channel + '运行摘要无效');
    assert.ok(sha256(source.method?.release_digest), channel + '方法发行摘要无效');
    assert.equal(source.method.plugin_id, plugin, channel + '方法不一致');
    assert.equal(source.method.capability, capability, channel + '能力不一致');
    const selected = studies.filter(study => study.id === source.study_id);
    assert.equal(selected.length, 1, channel + '必须使用发布记录中的研究');
    assert.equal(selected[0].revision, source.study_revision, channel + '研究修订发生变化');
    assert.deepEqual(selected[0].definition.method, source.method, channel + '研究方法发生变化');
    return [channel, { source, study: selected[0] }];
  }));
}

// GET ?view=full verifies stored bytes on the server. Compare its immutable
// identities and complete definition before stripping any copy-local fields.
export function verifyPublishedTypeRun(workspaceId, { source, study }, run) {
  assert.equal(run?.integrity, 'verified', '发布运行完整性未验证');
  assert.equal(run.freshness, 'current', '发布运行不是当前输入');
  assert.ok(['succeeded', 'partial'].includes(run.status), '发布运行尚未完成');
  assert.equal(run.status, source.status, '发布运行状态不一致');
  assert.equal(run.id, source.run_id, '发布运行编号不一致');
  assert.equal(run.workspace, workspaceId, '发布运行工作区不一致');
  assert.equal(run.study, source.study_id, '发布运行研究不一致');
  for (const key of ['input_digest', 'output_digest']) assert.equal(run[key], source[key], '发布运行摘要不一致：' + key);
  const snapshot = run.snapshot;
  assert.equal(snapshot?.workspace_id, workspaceId, '发布快照工作区不一致');
  assert.equal(snapshot.study_id, source.study_id, '发布快照研究不一致');
  assert.equal(snapshot.workspace_revision, source.workspace_revision, '发布快照型号修订不一致');
  assert.equal(snapshot.study_revision, source.study_revision, '发布快照研究修订不一致');
  assert.deepEqual(snapshot.definition.method, source.method, '发布快照方法不一致');
  assert.deepEqual(study.definition, snapshot.definition, '当前研究的参数、工况或来源与发布运行不一致');
  return snapshot.definition;
}
