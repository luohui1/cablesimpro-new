import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fauxAssistantMessage, fauxText, fauxToolCall } from '@earendil-works/pi-ai';
import { createApp } from '../host/server.ts';
import type { ProjectView, RunRecord } from '../shared/types.ts';
import { scriptedModel, steps, toolText } from './support.ts';

test('typed Agent presentation reuses immutable engineering results, refuses empty charts and survives restart', { timeout: 60_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'cable-studio-presentation-'));
  const { faux, runtime } = await scriptedModel();
  let app = createApp({ home, runtime });
  const invoke = <T = unknown>(id: string, input: object) => app.studio.invoke(id, input, { by: 'human' }) as Promise<T>;
  const requested = (input: Parameters<typeof fauxToolCall>[1]) => fauxAssistantMessage([fauxToolCall('present_saved_run', input)], { stopReason: 'toolUse' });
  try {
    const make = (name: string) => invoke<ProjectView>('project.create', { name, model_id: 'system.yjq02-110kv-800' });
    const one = await make('图表验证工程');
    const two = await make('隔离工程');
    const project = one.meta.id;
    const scan = await invoke<RunRecord>('run.sweep', { project, variable: 'soil_thermal_resistivity', values: [0.7, 1.2, 1.8] });
    await invoke('conditions.set', { project, frequency_hz: 100 });
    const refused = await invoke<RunRecord>('run.sweep', { project, variable: 'soil_thermal_resistivity', values: [1, 1.5] });
    assert.equal(scan.sweep?.points.filter(point => typeof point.ampacity_a === 'number').length, 3);
    assert.equal(refused.sweep?.points.some(point => typeof point.ampacity_a === 'number'), false);
    const stored = app.studio.store.runs(project).length;
    let emptyMessage = '';
    let scopeMessage = '';
    faux.setResponses([
      requested({ project, run: scan.id, view: 'chart' }),
      requested({ project, run: refused.id, view: 'chart' }),
      context => { emptyMessage = toolText(context); return requested({ project: two.meta.id, run: scan.id, view: 'table' }); },
      context => { scopeMessage = toolText(context); return requested({ project, run: refused.id, view: 'table' }); },
      fauxAssistantMessage([fauxText('保存的事实已呈现。')]),
    ]);
    const opened = await app.agent.send(undefined, '把已保存的参数扫描画出来，并检查拒算点。', [],
      { projectId: project, expectedRevision: app.studio.store.meta(project).revision });
    await app.agent.idle(opened.session);
    const saved = await app.agent.view(opened.session);
    assert.deepEqual(steps(saved).map(step => step.status), ['done', 'failed', 'failed', 'done']);
    assert.match(emptyMessage, /没有可绘制/);
    assert.match(scopeMessage, /工程范围/);
    const chart = { kind: 'run', presentation: 'chart', project, run: scan.id, href: `/p/${project}?run=${scan.id}` };
    assert.deepEqual(steps(saved)[0].card, chart);
    assert.equal(steps(saved).at(-1)?.card?.kind, 'run');
    assert.equal(app.studio.store.runs(project).length, stored, 'presentation never runs a solver or saves another run');

    await app.close();
    app = createApp({ home, runtime });
    assert.deepEqual(steps(await app.agent.view(opened.session))[0].card, chart, 'historical chat replays the exact registered presentation');
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});
