// The ordinary Studio host checks the sealed method's actual input preparation, not a model's judgement.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fauxAssistantMessage, fauxText, fauxToolCall } from '@earendil-works/pi-ai';
import { createApp } from '../host/server.ts';
import type { ProjectView, RatingPreflight, RunRecord } from '../shared/types.ts';
import { scriptedModel, steps, toolResult } from './support.ts';

test('method preflight is deterministic, read-only, scoped and reports the real method refusal', { timeout: 90_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'cable-studio-preflight-'));
  const { faux, runtime } = await scriptedModel();
  const app = createApp({ home, runtime });
  const human = { by: 'human' } as const;
  const call = async <T>(op: string, params: Record<string, unknown>): Promise<T> => await app.studio.invoke(op, params, human) as T;
  const model_id = 'system.cu-xlpe-al-400';
  try {
    const single = await call<ProjectView>('project.create', { name: '预检单回路', model_id });
    const multi = await call<ProjectView>('project.create', { name: '缺输入的双回路', model_id });
    const project = single.meta.id;
    const two = multi.layouts.find(layout => layout.circuits === 2);
    assert.ok(two);
    await call('installation.set', { project: multi.meta.id, layout: two.kind });
    const before = await app.studio.view(project);
    const prep = await call<RatingPreflight>('run.preflight', { project });
    assert.equal(prep.status, 'limited', 'demo sources cannot be called fully verified');
    assert.equal(prep.evidence.phase, 'check');
    assert.match(prep.evidence.manifest_sha256 ?? '', /^[a-f0-9]{64}$/);
    assert.equal(prep.evidence.inputs_sha256, before.inputs_sha256);
    assert.ok(prep.checks.some(row => row.label === '方法适用性' && row.status === 'pass'));
    assert.ok(!('ampacity' in prep) && !('temperature' in prep));
    assert.deepEqual(await call('run.preflight', { project }), prep, 'same saved input and plugin yield identical check evidence');
    assert.deepEqual(await app.studio.view(project), before, 'no run, solution, revision write, or input mutation');

    const missing = await call<RatingPreflight>('run.preflight', { project: multi.meta.id });
    assert.equal(missing.status, 'blocked');
    assert.ok(missing.checks.some(row => row.path === '/parameters/per_cable_losses' && row.detail.includes('MULTICIRCUIT_ELECTRICAL_MODEL_REQUIRED')));
    assert.deepEqual(app.studio.store.runs(multi.meta.id), []);

    // Malformed imported inputs are represented without an invented value or a running solver.
    const conditions = app.studio.store.parts(multi.meta.id).conditions;
    app.studio.store.writePart(multi.meta.id, 'conditions', { ...conditions, currents_a: [] });
    const noLoad = await call<RatingPreflight>('run.preflight', { project: multi.meta.id });
    assert.equal(noLoad.status, 'blocked');
    assert.ok(noLoad.checks.some(row => row.path === '/conditions/currents_a' && row.detail.includes('请填写负荷电流')));
    app.studio.store.writePart(multi.meta.id, 'conditions', conditions);

    const makeTool = (id: string) => fauxAssistantMessage([fauxToolCall('preflight_rating', { project: id })], { stopReason: 'toolUse' });
    let fromTool: RatingPreflight | undefined;
    faux.setResponses([
      makeTool(multi.meta.id),
      makeTool(project),
      context => { fromTool = toolResult(context); return fauxAssistantMessage([fauxText('真预检结果在卡片里。')]); },
    ]);
    const binding = { projectId: project, expectedRevision: before.meta.revision };
    const { session } = await app.agent.send(undefined, '判断当前输入是否适用，不计算', [], binding);
    await app.agent.idle(session);
    const visible = steps(await app.agent.view(session));
    assert.deepEqual(visible.map(step => step.status), ['failed', 'done']);
    const card = visible[1].card;
    assert.ok(card?.kind === 'rating_preflight');
    assert.equal(card.project, project);
    assert.equal(card.href, '/p/' + project);
    assert.equal(card.expectedRevision, before.meta.revision);
    assert.deepEqual(card.evidence, prep.evidence);
    assert.deepEqual(fromTool?.checks, prep.checks);
    assert.equal(app.studio.store.meta(project).revision, before.meta.revision);
    assert.equal(app.studio.store.runs(project).length, 0);

    const rated = await call<RunRecord>('run.rate', { project });
    assert.equal(rated.status, 'succeeded');
    assert.equal(rated.inputs_sha256, prep.evidence.inputs_sha256, 'separate explicit run uses the preflight input snapshot');
    assert.equal(rated.manifest_sha256, prep.evidence.manifest_sha256, 'preflight and run refer to the same sealed release');
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});
