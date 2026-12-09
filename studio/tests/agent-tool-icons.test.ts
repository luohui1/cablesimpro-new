import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { skillReader } from '../host/agent-tools.ts';
import { createApp } from '../host/server.ts';
import { toolAction, toolActionIcon } from '../ui/agent/tool-icons.ts';

const iconExists = (path: string) => existsSync(new URL(`../../design/icons/${path}.svg`, import.meta.url));
test('operation registry and the restricted skill reader have supported action icons', async () => {
  const home = mkdtempSync(join(tmpdir(), 'cable-tool-icons-'));
  const app = createApp({ home, runtime: null });
  try {
    const tools = [...app.studio.agentOperations().map(operation => operation.tool!), skillReader([], () => '').name];
    assert.ok(tools.length > 30);
    for (const name of tools) {
      const icon = toolActionIcon(name);
      assert.notEqual(toolAction(name).family, 'other', `${name} must map to a real action family`);
      assert.notEqual(icon, 'agent/step-run', `${name} must map to a semantic icon`);
      assert.ok(iconExists(icon), `${name}: missing design/icons/${icon}.svg`);
    }
  } finally {
    await app.close();
    rmSync(home, { force: true, recursive: true });
  }
});

test('key actions have distinct engineering icons; untrusted/legacy names fall back safely', () => {
  const kinds = ['run_rating', 'preflight_rating', 'run_sweep', 'compare_rating_runs', 'build_geometry', 'get_spec',
    'import_series', 'export_specification', 'rename_project'];
  assert.equal(new Set(kinds.map(toolActionIcon)).size, kinds.length);
  assert.equal(toolActionIcon('run_rating'), 'calc/ampacity');
  assert.equal(toolActionIcon('preflight_rating'), 'run/preflight');
  for (const name of ['运行校核', 'toString', '__proto__', 'not-installed', '']) assert.equal(toolActionIcon(name), 'agent/step-run');
  assert.ok(iconExists('agent/step-run'));
});

test('action families are based on stable tool identities, never the state or translated label', () => {
  assert.equal(toolAction('get_run').family, 'read');
  assert.equal(toolAction('run_rating').family, 'compute');
  assert.equal(toolAction('compare_rating_runs').family, 'visualize');
  assert.equal(toolAction('set_conditions').family, 'change');
  assert.equal(toolAction('export_report').family, 'deliver');
  assert.equal(toolAction('运行校核').family, 'other');
});
