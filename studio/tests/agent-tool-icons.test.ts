import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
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
      assert.ok(iconExists(`agent-custom/${icon.replace('/', '-')}`), `${name}: missing original Agent artwork`);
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

test('Agent icon artwork uses the native 24px stroke system without copied or linked paths', () => {
  const dir = new URL('../../design/icons/agent-custom/', import.meta.url);
  const assets = readdirSync(dir).filter(file => file.endsWith('.svg'));
  const artwork = assets.map(file => {
    const svg = readFileSync(new URL(file, dir), 'utf8');
    for (const attribute of ['viewBox="0 0 24 24"', 'fill="none"', 'stroke="currentColor"', 'stroke-width="1.5"']) {
      assert.ok(svg.includes(attribute), `${file} is missing ${attribute}`);
    }
    assert.doesNotMatch(svg, /<(script|style|image|foreignObject|use)\b|(?:href|on\w+)\s*=/i, file);
    const vector = (markup: string) => markup.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/<title>[\s\S]*?<\/title>/, '').replace(/\s+/g, '');
    const separator = file.indexOf('-');
    const previous = new URL(`../${file.slice(0, separator)}/${file.slice(separator + 1)}`, dir);
    if (existsSync(previous)) assert.notEqual(vector(svg), vector(readFileSync(previous, 'utf8')), file);
    return vector(svg);
  });
  assert.ok(artwork.length >= 70);
  assert.equal(new Set(artwork).size, artwork.length);
});
