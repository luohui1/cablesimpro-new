// Ordinary Studio host only. All model responses are scripted; the engineering operations and HTTP routes are real.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fauxAssistantMessage, fauxText, fauxToolCall } from '@earendil-works/pi-ai';
import { chatMessages, type PiMessage } from '../host/chat-view.ts';
import { createApp, type App } from '../host/server.ts';
import type { AgentProjectScope, ChatView, ProjectView, Proposal, RatingComparison, RunRecord } from '../shared/types.ts';
import { next, scriptedModel, steps, toolResult, toolText } from './support.ts';

test('scoped ordinary Agent reads and compares real runs, enforces scope, and requires fresh approval', { timeout: 120_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'cable-studio-scoped-'));
  const { faux, runtime } = await scriptedModel();
  let app: App = createApp({ home, runtime });
  const listen = async () => {
    await new Promise<void>(done => app.server.listen(0, '127.0.0.1', done));
    const address = app.server.address();
    assert.ok(address && typeof address !== 'string');
    return `http://127.0.0.1:${address.port}`;
  };
  let url = await listen();
  const json = async <T = any>(path: string, body?: unknown, status = 200): Promise<T> => {
    const response = await fetch(url + path, body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const value = await response.json();
    assert.equal(response.status, status, JSON.stringify(value));
    return value as T;
  };
  const tool = (name: string, args: Parameters<typeof fauxToolCall>[1]) =>
    fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: 'toolUse' });
  const done = fauxAssistantMessage([fauxText('已读取宿主结果。')]);
  const post = (body: unknown, status = 200) => json('/api/chat/messages', body, status);
  const operation = <T = any>(name: string, body: unknown) => json<T>('/api/ops/' + name, body);
  try {
    const model_id = 'system.yjq02-110kv-800';
    const project = (await operation<ProjectView>('project.create', { name: '试验工程', model_id })).meta.id;
    const other = (await operation<ProjectView>('project.create', { name: '另一个工程', model_id })).meta.id;
    await operation('conditions.set', { project, currents_a: [600] });
    const baseline = await operation<RunRecord>('run.rate', { project });
    const otherRun = await operation<RunRecord>('run.rate', { project: other });
    await operation('conditions.set', { project, ambient_temperature_c: 30 });
    const view = () => json<ProjectView>('/api/projects/' + project);
    const binding = async (): Promise<AgentProjectScope> => ({ projectId: project, expectedRevision: (await view()).meta.revision, runId: baseline.id });
    const scope = await binding();
    assert.equal((await post({ text: '不校验这个', scope: { ...scope, expectedRevision: 1 } }, 409)).error.code, 'AGENT_SCOPE_STALE');
    assert.equal((await post({ text: '不校验这个', scope: { ...scope, runId: otherRun.id } }, 404)).error.code, 'RUN_UNKNOWN');
    assert.equal((await post({ text: '不校验这个', scope: { ...scope, expectedRevision: '1' } }, 400)).error.code, 'AGENT_SCOPE_INVALID');

    let seenRun: any;
    let seenComparison: any;
    let crossDenied = '';
    let wrongRunDenied = '';
    let modelRequest = '';
    faux.setResponses([
      context => { modelRequest = JSON.stringify(context); return tool('get_project', { project: other }); },
      context => { crossDenied = toolText(context); return tool('get_run', { project, run: otherRun.id }); },
      context => { wrongRunDenied = toolText(context); return tool('run_rating', { project }); },
      context => {
        seenRun = toolResult(context);
        const run = app.studio.store.runs(project)[0].id;
        return tool('compare_rating_runs', { project, baseline: baseline.id, candidate: run });
      },
      context => { seenComparison = toolResult(context); return done; },
    ]);
    const { session } = await post({ text: '比较历史和当前校核，外部项目不要读', scope });
    await app.agent.idle(session);
    const finished = await json<ChatView>('/api/chat/sessions/' + session);
    assert.deepEqual(finished.scope, scope);
    assert.deepEqual(steps(finished).map(step => step.status), ['failed', 'failed', 'done', 'done']);
    assert.match(crossDenied, /工程范围/);
    assert.match(wrongRunDenied, /没有这条运行记录/);
    assert.ok(modelRequest.includes(scope.projectId) && modelRequest.includes(baseline.id));
    assert.ok(!app.agent.inspect(session).tools.includes('create_project'));
    const newRun = app.studio.store.run(project, app.studio.store.runs(project)[0].id);
    assert.equal(newRun.by, 'agent');
    assert.equal(newRun.task_id, session);
    assert.equal(newRun.status, 'succeeded');
    assert.ok(seenRun);
    const cards = steps(finished).map(step => step.card);
    assert.equal(cards.at(-2)?.kind, 'run');
    const card = cards.at(-1);
    assert.equal(card?.kind, 'rating_comparison');
    if (card?.kind === 'rating_comparison') assert.deepEqual(card.comparison, seenComparison);
    assert.equal(seenComparison.baseline.value_a, baseline.summary!.ampacity!.value_a);
    assert.equal(seenComparison.candidate.value_a, newRun.summary!.ampacity!.value_a);
    assert.equal(seenComparison.delta_a, newRun.summary!.ampacity!.value_a - baseline.summary!.ampacity!.value_a);
    assert.equal((await post({ session, text: '换工程', scope: { ...scope, projectId: other } }, 409)).error.code, 'AGENT_SCOPE_MISMATCH');

    // These fixed tools are available on the existing scoped conversation, not raw browser or shell access.
    const scopedTools = app.agent.inspect(session).tools;
    for (const name of ['list_runs', 'list_project_deliveries', 'export_report', 'list_corrections', 'get_correction', 'open_in_workbench']) {
      assert.ok(scopedTools.includes(name), name);
    }
    assert.ok(!scopedTools.includes('correct_ampacity_gb50217'));
    let indexed: any, delivered: any, correctionIndex: any;
    const rejected: string[] = [];
    faux.setResponses([
      tool('list_runs', { project, limit: 2 }),
      context => { indexed = toolResult(context); return tool('export_report', { project, run: baseline.id }); },
      tool('list_project_deliveries', { project, limit: 2 }),
      context => { delivered = toolResult(context); return tool('list_corrections', { project }); },
      context => { correctionIndex = toolResult(context); return tool('open_in_workbench', { project, run: baseline.id }); },
      tool('open_in_workbench', { target: 'cad' }),
      tool('open_in_workbench', { target: 'deliveries' }),
      context => { rejected.push(toolText(context)); return tool('open_in_workbench', { target: 'project', project: other }); },
      context => { rejected.push(toolText(context)); return tool('list_project_deliveries', { project: other }); },
      context => { rejected.push(toolText(context)); return tool('get_correction', { project: other, correction: 'corr-1a2b3c4d' }); },
      context => { rejected.push(toolText(context)); return tool('export_report', { project, run: otherRun.id }); },
      context => { rejected.push(toolText(context)); return done; },
    ]);
    await post({ session, text: '列出本工程历史、导出基准计算书及打开工程证据。' });
    await app.agent.idle(session);
    assert.equal(indexed.total, 2);
    assert.deepEqual(indexed.rows.map((row: { run: string }) => row.run), [newRun.id, baseline.id]);
    assert.equal(indexed.rows[1].current_inputs, false);
    const firstPage = await operation<{ next_offset: number; rows: { run: string }[] }>('run.list', { project, kind: 'rating', limit: 1 });
    assert.equal(firstPage.next_offset, 1);
    assert.equal(firstPage.rows[0].run, newRun.id);
    const secondPage = await operation<{ next_offset: number | null; rows: { run: string }[] }>('run.list', { project, kind: 'rating', limit: 1, offset: firstPage.next_offset });
    assert.equal(secondPage.next_offset, null);
    assert.equal(secondPage.rows[0].run, baseline.id);
    assert.equal(delivered.total, 1);
    assert.equal(delivered.rows[0].run, baseline.id);
    assert.deepEqual(correctionIndex, []);
    assert.ok(rejected.slice(0, 4).every(text => /工程范围/.test(text)), JSON.stringify(rejected));
    assert.match(rejected[4], /没有这条运行记录/);
    const deliverySteps = steps(await json<ChatView>('/api/chat/sessions/' + session));
    assert.ok(deliverySteps.some(step => step.card?.kind === 'open' && step.card.href === `/p/${project}?run=${baseline.id}`));
    assert.ok(deliverySteps.some(step => step.card?.kind === 'open' && step.card.href === '/library?cad=true'));
    assert.ok(deliverySteps.some(step => step.card?.kind === 'file' && step.card.url === delivered.rows[0].url));
    const report = await fetch(url + delivered.rows[0].url);
    assert.equal(report.status, 200);
    assert.match(await report.text(), /计算书/);
    for (const [target, href] of [['runs', '/runs'], ['deliveries', '/deliveries'], ['methods', '/methods'], ['cad', '/library?cad=true']]) {
      const result = await operation<{ href: string }>('workbench.open', { target });
      assert.equal(result.href, href);
    }

    // Restart: the stored boundary still applies even if the caller leaves scope out on a follow-up.
    await app.close();
    app = createApp({ home, runtime });
    url = await listen();
    assert.deepEqual((await json<ChatView>('/api/chat/sessions/' + session)).scope, scope);
    let staleMessage = '';
    faux.setResponses([
      tool('run_rating', { project }),
      context => { staleMessage = toolText(context); return tool('get_run', { project, run: baseline.id }); },
      tool('list_runs', { project }),
      done,
    ]);
    await post({ session, text: '读取历史并试图在旧修订上计算' });
    await app.agent.idle(session);
    assert.match(staleMessage, /工程修订已变化/);
    assert.equal(steps(await json<ChatView>('/api/chat/sessions/' + session)).at(-1)?.status, 'done');

    const propose = async () => {
      faux.setResponses([tool('set_conditions', { project, ambient_temperature_c: 35 }), done]);
      const pending = next(app, 'proposal', event => event.proposal.status === 'pending');
      const { session: id } = await post({ text: '提议改到 35 °C', scope: await binding() });
      return { id, proposal: (await pending).proposal };
    };
    let plan = await propose();
    let decision = '/api/proposals/' + plan.proposal.id + '/decision';
    assert.equal((await view()).parts.conditions.ambient_temperature_c, 30, 'there is no mutation before review');
    assert.equal((await json(decision, { accept: true, session }, 403)).error.code, 'PROPOSAL_SESSION_MISMATCH');
    assert.equal((await json(decision, { accept: true }, 403)).error.code, 'PROPOSAL_SESSION_MISMATCH');
    await operation('conditions.set', { project, ambient_temperature_c: 31 });
    assert.equal((await json(decision, { accept: true, session: plan.id }, 409)).error.code, 'AGENT_SCOPE_STALE');
    await app.agent.idle(plan.id);
    assert.equal((await view()).parts.conditions.ambient_temperature_c, 31);
    assert.equal(steps(await json<ChatView>('/api/chat/sessions/' + plan.id)).at(-1)?.proposal?.status, 'rejected');

    plan = await propose();
    decision = '/api/proposals/' + plan.proposal.id + '/decision';
    await json(decision, { accept: true, session: plan.id });
    await app.agent.idle(plan.id);
    assert.equal((await view()).parts.conditions.ambient_temperature_c, 35);
    assert.equal(steps(await json<ChatView>('/api/chat/sessions/' + plan.id)).at(-1)?.status, 'done');
    assert.equal((await json(decision, { accept: true, session: plan.id }, 404)).error.code, 'PROPOSAL_UNKNOWN');

    // Synthetic variants of a real archived result exercise comparability and incomplete-evidence gates.
    const { id: _rid, sequence: _sequence, created: _created, ...record } = baseline;
    const different = app.studio.store.saveRun(project, { ...record, method_version: 'different-method' });
    const missing = app.studio.store.saveRun(project, { ...record, summary: undefined });
    const comparison = await operation<RatingComparison>('run.compare', { project, baseline: baseline.id, candidate: different.id });
    assert.equal(comparison.delta_a, null);
    assert.match(comparison.note, /不同/);
    const bad = await json('/api/ops/run.compare', { project, baseline: baseline.id, candidate: missing.id }, 422);
    assert.equal(bad.error.code, 'COMPARISON_INCOMPLETE');
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});


test('one approved step remains one step when a streamed assistant snapshot overlaps the archived message', () => {
  const message: PiMessage = { role: 'assistant', content: [{ type: 'toolCall', id: 'one', name: 'set_conditions' }] };
  const proposal: Proposal = { id: 'pr-1', session_id: 'chat', step_id: 'one', operation: 'conditions.set', title: '工况', changes: [], status: 'pending' };
  const parts = chatMessages({
    messages: [message], partial: message, queued: [], running: true,
    proposals: new Map([['one', proposal]]), describe: () => ({ label: '修改工况' }),
  }).flatMap(item => item.parts);
  assert.deepEqual(parts.map(part => part.type === 'step' ? [part.id, part.status] : null), [['one', 'waiting_review']]);
});
