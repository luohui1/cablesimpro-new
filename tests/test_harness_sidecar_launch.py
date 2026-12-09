"""Exercise the child boundary: model keys stay out and failed launches leave no process."""
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import sqlite3
import subprocess
import sys
import time

import pytest

from studio.fusion.launch import running

ROOT = Path(__file__).resolve().parents[1]


@pytest.mark.skipif(not shutil.which('node'), reason='Node is required for the Agent sidecar')
def test_sidecar_has_only_the_private_link_and_is_closed_after_a_parent_failure(tmp_path):
    entry = tmp_path / 'studio/fusion/server.ts'
    entry.parent.mkdir(parents=True)
    receipt = tmp_path / 'started.json'
    entry.write_text('''
import { writeFileSync } from 'node:fs';
writeFileSync(process.env.CHECK_RECEIPT, JSON.stringify({
  hasBackendKey: Boolean(process.env.CABLESIM_LLM_API_KEY),
  hasFallbackKey: Boolean(process.env.CABLE_STUDIO_MODEL_API_KEY),
  hasPrivateLink: Boolean(process.env.CABLESIM_AGENT_SIDECAR_TOKEN),
}));
setInterval(() => {}, 1000);
''', encoding='utf-8')
    environment = {**os.environ, 'CHECK_RECEIPT': str(receipt),
                   'CABLESIM_LLM_API_KEY': secrets.token_urlsafe(32),
                   'CABLE_STUDIO_MODEL_API_KEY': secrets.token_urlsafe(32),
                   'CABLESIM_AGENT_SIDECAR_TOKEN': secrets.token_urlsafe(32)}
    with pytest.raises(RuntimeError, match='parent startup failed'):
        with running(tmp_path, environment) as child:
            deadline = time.monotonic() + 5
            while not receipt.exists() and child.poll() is None and time.monotonic() < deadline:
                time.sleep(.02)
            assert json.loads(receipt.read_text()) == {
                'hasBackendKey': False, 'hasFallbackKey': False, 'hasPrivateLink': True}
            raise RuntimeError('parent startup failed')
    assert child.poll() is not None
    assert Path(receipt).is_file()


@pytest.mark.skipif(os.name == 'nt', reason='The isolated harness fixture uses POSIX directory links')
@pytest.mark.skipif(not shutil.which('node') or not all((ROOT / name).exists() for name in (
    'frontend/node_modules/vite/bin/vite.js', 'frontend/dist/index.html',
    'studio/node_modules', 'studio/dist-fusion/fusion.html',
)), reason='Build the frontend and fusion UI with their locked Node dependencies first')
@pytest.mark.parametrize('failure', [None, 'walk', 'startup'], ids=['complete', 'walk-failed', 'startup-failed'])
def test_isolated_type_walk_owns_the_real_sidecar_and_cleans_up(tmp_path, failure):
    """Use the shipped services; only the browser walk is replaced by a read-only HTTP probe."""
    repository = tmp_path / 'repository'
    scripts = repository / 'frontend/scripts'
    scripts.mkdir(parents=True)
    for name in ('backend', 'studio', 'cablesim_sdk', 'plugins', 'plugin-spec', 'design'):
        (repository / name).symlink_to(ROOT / name, target_is_directory=True)
    for name in ('node_modules', 'dist'):
        (repository / 'frontend' / name).symlink_to(ROOT / 'frontend' / name, target_is_directory=True)
    for name in ('package.json', 'vite.config.ts'):
        shutil.copyfile(ROOT / 'frontend' / name, repository / 'frontend' / name)
    shutil.copyfile(ROOT / 'frontend/scripts/isolated-e2e.mjs', scripts / 'isolated-e2e.mjs')
    (scripts / 'verify-workbench-types.mjs').write_text('''
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const base = process.env.FRONTEND_URL;
assert.equal(process.env.CABLESIM_AGENT_KEY_STORE, 'memory');
assert.equal(Object.keys(process.env).some(name => /^(CABLESIM_LLM_|CABLE_STUDIO_MODEL_|CABLESIM_AGENT_SIDECAR_|FUSION_)/.test(name)), false);
const status = await fetch(base + '/agent-sidecar/api/status');
assert.equal(status.status, 200);
assert.equal((await status.json()).agent.configured, false);
const sessions = await fetch(base + '/agent-sidecar/api/chat/sessions');
assert.equal(sessions.status, 200);
assert.deepEqual(await sessions.json(), []);
const page = await fetch(base + '/agent-app/fusion.html');
assert.equal(page.status, 200);
const html = await page.text();
const asset = /src="([^\"]+\\.js)"/.exec(html)?.[1];
assert.ok(asset?.startsWith('/agent-app/assets/'));
assert.equal((await fetch(new URL(asset, base))).status, 200);
await fs.writeFile(process.env.CHECK_RECEIPT, JSON.stringify({
  backend: process.env.BACKEND_URL, frontend: base, agent: 'real; model unconfigured; empty history',
}));
if (process.env.CHECK_FAIL_WALK === '1') throw new Error('intentional walkthrough failure');
''', encoding='utf-8')
    source = tmp_path / 'source.sqlite'
    with sqlite3.connect(source) as connection:
        connection.execute('CREATE TABLE probe (value TEXT)')
    original = source.read_bytes()
    receipt = tmp_path / 'seen.json'
    environment = {**os.environ, 'PYTHON': sys.executable, 'E2E_DEV': '0',
                   'E2E_DATABASE_SOURCE': str(source), 'CHECK_RECEIPT': str(receipt),
                   'CHECK_FAIL_WALK': '1' if failure == 'walk' else '0',
                   'CABLESIM_LLM_API_KEY': secrets.token_urlsafe(32),
                   'CABLE_STUDIO_MODEL_API_KEY': secrets.token_urlsafe(32)}
    if failure == 'startup':
        # The formal Python launcher must reject a missing Node runtime and unwind.
        # The already resolved Node executable below still runs the actual harness.
        environment['PATH'] = ''
    completed = subprocess.run(
        [shutil.which('node'), str(scripts / 'isolated-e2e.mjs'), 'verify-workbench-types.mjs'],
        cwd=repository, env=environment,
        capture_output=True, text=True, encoding='utf-8', timeout=180,
    )
    output = completed.stdout + completed.stderr
    assert (completed.returncode != 0) is (failure is not None), output
    if failure == 'walk':
        assert 'intentional walkthrough failure' in output
    if failure == 'startup':
        assert 'Agent 需要 Node.js' in output
        assert not receipt.exists(), 'a failed launch must never start the walkthrough'
    else:
        assert json.loads(receipt.read_text())['agent'] == 'real; model unconfigured; empty history', output
    assert source.read_bytes() == original, 'the original database is read-only'
    assert '本任务服务与子进程退出、端口关闭已核对。' in output
    assert '临时验收数据库、服务与目录已清理：true' in output
    assert list((repository / '.tmp/frontend-e2e').iterdir()) == []
    ports = [int(value) for matches in re.findall(r'PID \d+ / (\d+)|真实 Agent 服务端口：(\d+)', output)
             for value in matches if value]
    assert len(ports) == (1 if failure == 'startup' else 3), output
    for port in ports:
        with socket.socket() as probe:
            assert probe.connect_ex(('127.0.0.1', port)) != 0, f'owned service survived on {port}'
