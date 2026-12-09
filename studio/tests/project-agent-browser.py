"""Real production-start browser smoke test. Build Studio first, then run with
python studio/tests/project-agent-browser.py [--require-scope].
Requires Python Playwright, its Chromium or CHROMIUM_PATH, and normal Studio deps.
"""
import argparse
import contextlib
import json
import math
import os
from pathlib import Path
import re
import signal
import socket
import subprocess
import tempfile
import threading
import time
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from itertools import count
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen

from playwright.sync_api import expect, sync_playwright
expect.set_options(timeout=18000)

STUDIO = Path(__file__).resolve().parents[1]
MODEL = 'cable-studio-local-fixture'
MOCK_KEY = 'fake-key-for-loopback-fixture'
CASE = '110 kV 单芯电缆 · Agent 验收'
SCOPE = argparse.ArgumentParser()
SCOPE.add_argument('--require-scope', action='store_true',
                   help='require structured project context and compare shortcut, not the previous draft-only handoff')
ARGS = SCOPE.parse_args()
TOOL_IDS = count()


def http(base, path, body=None):
    req = Request(base + path, headers={'Content-Type': 'application/json'},
                  data=json.dumps(body).encode() if body is not None else None)
    with urlopen(req, timeout=30) as reply:
        return json.load(reply)


def op(base, name, body):
    return http(base, '/api/ops/' + name, body)


def tool(name, params, number):
    return {'index': number, 'id': 'call_fixture_' + str(next(TOOL_IDS)), 'type': 'function',
            'function': {'name': name, 'arguments': json.dumps(params)}}


class MockProvider(BaseHTTPRequestHandler):
    scheme = deque()
    observed = []

    def log_message(self, *_args):
        pass

    def do_POST(self):
        assert self.path == '/v1/chat/completions', self.path
        assert self.headers.get('Authorization') == 'Bearer ' + MOCK_KEY
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        assert body['model'] == MODEL
        delta, finish = self.scheme.popleft()(body)
        def chunk(delta, finish=None):
            return {'id': 'fixture-chunk', 'object': 'chat.completion.chunk', 'model': MODEL,
                    'created': 1, 'choices': [{'index': 0, 'delta': delta, 'finish_reason': finish}]}
        payload = ''.join('data: ' + json.dumps(c) + '\n\n' for c in
                          (chunk({'role': 'assistant'}), chunk(delta), chunk({}, finish)))
        data = (payload + 'data: [DONE]\n\n').encode()
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)


@contextlib.contextmanager
def host(mock_port=None):
    # Explicit environment allowlist: never inherit provider credentials or use the normal project database.
    env = {k: os.environ[k] for k in ('PATH', 'HOME', 'LANG', 'LC_ALL', 'SYSTEMROOT', 'CABLE_STUDIO_PYTHON') if k in os.environ}
    env.update(PI_OFFLINE='1', PI_TELEMETRY='0')
    with tempfile.TemporaryDirectory(prefix='cable-project-agent-qa-') as root:
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        env.update(HOME=root, CABLE_STUDIO_HOME=root, CABLE_STUDIO_PORT=str(port))
        if mock_port:
            env.update(CABLE_STUDIO_MODEL_BASE_URL=f'http://127.0.0.1:{mock_port}/v1',
                       CABLE_STUDIO_MODEL_ID=MODEL, CABLE_STUDIO_MODEL_API_KEY=MOCK_KEY)
        with tempfile.TemporaryFile() as logs:
            child = subprocess.Popen(['npm', 'start'], cwd=STUDIO, env=env, stdout=logs,
                                     stderr=subprocess.STDOUT, start_new_session=True)
            base = f'http://127.0.0.1:{port}'
            try:
                for _ in range(100):
                    try:
                        status = http(base, '/api/status')
                        break
                    except OSError:
                        if child.poll() is not None:
                            raise RuntimeError('ordinary npm start exited')
                        time.sleep(.15)
                else:
                    raise RuntimeError('ordinary npm start did not respond')
                assert status['agent']['configured'] == bool(mock_port), status['agent']
                yield base
            except Exception:
                logs.seek(0)
                print(logs.read().decode(errors='replace'), flush=True)
                raise
            finally:
                if child.poll() is None:
                    os.killpg(child.pid, signal.SIGTERM)
                    try:
                        child.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        os.killpg(child.pid, signal.SIGKILL)
                        child.wait()


def seed(base, history=True):
    project = op(base, 'project.create', {'name': CASE, 'model_id': 'system.yjq02-110kv-800'})['meta']['id']
    op(base, 'conditions.set', {'project': project, 'currents_a': [600]})
    if not history:
        return project
    old = op(base, 'run.rate', {'project': project})
    assert math.isclose(old['summary']['ampacity']['value_a'], 918.6258, abs_tol=.15), old['summary']
    op(base, 'conditions.set', {'project': project, 'ambient_temperature_c': 30})
    current = op(base, 'run.rate', {'project': project})
    assert abs(current['summary']['ampacity']['value_a'] - old['summary']['ampacity']['value_a']) > 1
    return project, old, current


def launch(page, base, project):
    page.goto(base + '/')
    expect(page).to_have_url(re.compile(r'/library(?:[?#].*)?$'))
    if page.viewport_size['width'] < 500:
        page.get_by_role('button', name='切换工程侧栏').click()
        scope = page.get_by_role('dialog', name='工程导航')
        expect(scope).to_be_visible()
    else:
        scope = page.locator('aside[data-slot=sidebar]')
    scope.get_by_role('link', name=CASE, exact=True).click()
    expect(page).to_have_url(re.compile(r'/p/' + re.escape(project) + r'$'))
    heading = page.get_by_role('heading', name=CASE, exact=True)
    if page.viewport_size['width'] < 500 and not ARGS.require_scope:
        # Baseline mobile header can shrink the title to zero width.
        expect(heading).to_be_attached()
    else:
        expect(heading).to_be_visible()


def handoff(page, project, shortcut=None):
    page.get_by_role('tablist', name='工程侧栏').get_by_role('tab', name='Agent', exact=True).click()
    panel = page.get_by_role('tabpanel', name='Agent', exact=True)
    expect(panel.get_by_role('heading', name='工程上下文')).to_be_visible()
    panel.get_by_role('button', name=shortcut or '带当前上下文去 Agent', exact=True).click()
    expect(page).to_have_url(re.compile(r'/agent(?:\?.*)?$'))
    if ARGS.require_scope:
        params = parse_qs(urlsplit(page.url).query)
        assert params.get('project') == [project], params
        assert int(params['revision'][0]) > 0, params
        expect(page.get_by_role('region', name='已绑定工程上下文')).to_be_visible()
    return page.get_by_role('textbox', name='给 Agent 的消息')


def send(page, composer, phrase, project=None):
    # Preserve the context handoff body where it remains an editable draft.
    draft = composer.input_value()
    if phrase:
        composer.fill(f'{draft}\n{phrase}'.strip())
    with page.expect_response(lambda r: r.url.endswith('/api/chat/messages') and r.request.method == 'POST',
                              timeout=35000) as request:
        composer.press('Enter')
    response = request.value
    assert response.ok, response.text()
    sent = response.request.post_data_json
    if ARGS.require_scope and project:
        assert sent['scope']['projectId'] == project, sent
        assert sent['scope']['expectedRevision'] > 0, sent
    return response.json()['session']


def chat(base, session):
    return http(base, '/api/chat/sessions/' + session)


def revision_and_temperature(base, project):
    view = http(base, '/api/projects/' + project)
    return view['meta']['revision'], view['parts']['conditions']['ambient_temperature_c']


def refs(body, names):
    available = [candidate['function']['name'] for candidate in body['tools']]
    assert all(name in available for name in names), available


def compare_fixture(project, older, newer):
    def make_calls(body):
        MockProvider.observed.append(body)
        params = {'project': project}
        if ARGS.require_scope:
            refs(body, ['get_project', 'compare_rating_runs'])
            return {'tool_calls': [tool('get_project', params, 0),
                                   tool('compare_rating_runs', {**params, 'baseline': older['id'],
                                                                'candidate': newer['id']}, 1)]}, 'tool_calls'
        refs(body, ['get_project', 'get_run'])
        return {'tool_calls': [tool('get_project', params, 0),
                               tool('get_run', {**params, 'run': older['id']}, 1),
                               tool('get_run', {**params, 'run': newer['id']}, 2)]}, 'tool_calls'
    def summary(body):
        msgs = [message['content'] for message in body['messages'] if message['role'] == 'tool']
        objects = [json.loads(message) if isinstance(message, str) else message for message in msgs]
        if ARGS.require_scope:
            comparison = next(obj for obj in objects if 'delta_a' in obj)
            for key, run in [('baseline', older), ('candidate', newer)]:
                row = comparison[key]
                assert row['run'] == run['id'], row
                assert row['inputs_sha256'] == run['inputs_sha256'], row
                assert math.isclose(row['value_a'], run['summary']['ampacity']['value_a'], abs_tol=.001), row
            assert math.isclose(comparison['delta_a'], comparison['candidate']['value_a'] - comparison['baseline']['value_a'], abs_tol=.001)
        else:
            assert len(msgs) >= 3, msgs
            by_run = {v['run']: v['ampacity_a'] for v in objects if 'ampacity_a' in v and 'run' in v}
            for run in (older, newer):
                assert math.isclose(by_run[run['id']], run['summary']['ampacity']['value_a'], abs_tol=.001), by_run
        return {'content': '两条已保存的真实结果已对照。'}, 'stop'
    return [make_calls, summary]


def propose_fixture(project, temperature, must_fail=False):
    def start(body):
        refs(body, ['set_conditions'])
        return {'tool_calls': [tool('set_conditions', {'project': project, 'ambient_temperature_c': temperature}, 0)]}, 'tool_calls'
    def finish(body):
        msgs = [message['content'] for message in body['messages'] if message['role'] == 'tool']
        result_text = json.dumps(msgs, ensure_ascii=False)
        if must_fail:
            assert '审阅期间' in result_text or '过期' in result_text or '修订已变化' in result_text, result_text
        return {'content': '过期改动没有执行。' if must_fail else '已按批准修改工程。'}, 'stop'
    return [start, finish]


def configured(browser, base):
    project, older, newer = seed(base)
    page = browser.new_page(viewport={'width': 1440, 'height': 1000}, reduced_motion='reduce')
    page.set_default_timeout(35000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    launch(page, base, project)
    composer = handoff(page, project, '比较两条记录' if ARGS.require_scope else None)
    MockProvider.scheme.extend(compare_fixture(project, older, newer))
    if ARGS.require_scope:
        expect(composer).not_to_have_value(re.compile('inputs_sha256|ampacity_a'))
        page.get_by_role('region', name='已绑定工程上下文').get_by_role('button', name='比较两条记录').click()
        picker = page.get_by_role('dialog', name='选择要比较的记录')
        expect(picker).to_be_visible()
        picker.get_by_role('combobox', name='基准记录').click()
        page.get_by_role('option', name=re.compile(r'^#1 ')).click()
        picker.get_by_role('combobox', name='对照记录').click()
        page.get_by_role('option', name=re.compile(r'^#2 ')).click()
        picker.get_by_role('button', name='填入比较任务').click()
        expect(composer).to_have_value(re.compile(older['id']))
        expect(composer).to_have_value(re.compile(newer['id']))
        assert not MockProvider.observed, 'picking a comparison must not send a message'
    session = send(page, composer, '' if ARGS.require_scope else f'比较两条记录：{older["id"]} 和 {newer["id"]}', project)
    expect(page.get_by_text('两条已保存的真实结果已对照。', exact=True)).to_be_visible()
    assert MockProvider.observed, 'mock received no message'
    assert not chat(base, session)['waiting']
    if ARGS.require_scope:
        assert chat(base, session)['scope']['projectId'] == project
        assert chat(base, session)['scope']['runId'] == newer['id']
        card = page.locator('[data-card=rating-comparison]').first
        expect(card.get_by_role('heading', name='已保存校核记录比较')).to_be_visible()
        expect(card.get_by_role('link', name='打开基准 #1')).to_have_attribute('href', re.compile(older['id']))
        expect(card.get_by_role('link', name='打开对照 #2')).to_have_attribute('href', re.compile(newer['id']))
    revision, temperature = revision_and_temperature(base, project)
    assert temperature == 30
    assert len(http(base, '/api/projects/' + project)['runs']) == 2
    print('PASS real 110 kV project handoff and current/historical read-only comparison', flush=True)

    MockProvider.scheme.extend(propose_fixture(project, 35))
    send(page, composer, '把环境温度改到 35 °C，先请我批准。')
    approve = page.get_by_role('button', name='接受', exact=True).first
    expect(approve).to_be_visible()
    assert len(chat(base, session)['waiting']) == 1, 'exactly one proposal must wait server-side'
    assert revision_and_temperature(base, project) == (revision, 30)
    with page.expect_response(lambda r: re.search(r'/api/proposals/[^/]+/decision$', r.url) is not None) as decision:
        approve.click()
    assert decision.value.ok, decision.value.text()
    if ARGS.require_scope:
        assert decision.value.request.post_data_json['session'] == session
    expect(page.get_by_text('已按批准修改工程。', exact=True)).to_be_visible()
    assert revision_and_temperature(base, project) == (revision + 1, 35)
    assert http(base, f'/api/projects/{project}/runs/{older["id"]}')['id'] == older['id']
    print('PASS no write before approval; afterward new revision and old saved run verified', flush=True)

    if ARGS.require_scope:
        expect(page.get_by_text('当前修订已变更', exact=True)).to_be_visible()
    page.goto(base + '/p/' + project)
    composer = handoff(page, project)
    MockProvider.scheme.extend(propose_fixture(project, 41, must_fail=True))
    send(page, composer, '把环境温度改到 41 °C，发送审阅。', project if ARGS.require_scope else None)
    expect(approve).to_be_visible()
    op(base, 'conditions.set', {'project': project, 'ambient_temperature_c': 32})
    with page.expect_response(lambda r: re.search(r'/api/proposals/[^/]+/decision$', r.url) is not None) as stale_decision:
        approve.click()
    if ARGS.require_scope:
        assert stale_decision.value.status == 409, stale_decision.value.text()
        assert stale_decision.value.json()['error']['code'] == 'AGENT_SCOPE_STALE'
    expect(page.get_by_text('过期改动没有执行。', exact=True)).to_be_visible()
    expect(page.get_by_text(re.compile('已接受，但没有执行|审阅期间|提议已过期|工程修订已变化')).first).to_be_visible()
    assert revision_and_temperature(base, project) == (revision + 2, 32)
    print('PASS stale approval cannot overwrite a newer human change', flush=True)
    if ARGS.require_scope:
        page.goto(base + '/p/' + project)
        composer = handoff(page, project, '校核当前输入')
        expect(composer).to_have_value(re.compile('本机求解器'))
        def run_tool(body):
            refs(body, ['get_project', 'run_rating'])
            return {'tool_calls': [tool('get_project', {'project': project}, 0),
                                   tool('run_rating', {'project': project}, 1)]}, 'tool_calls'
        def read_rating(body):
            msgs = [message['content'] for message in body['messages'] if message['role'] == 'tool']
            rated = next(result for message in msgs
                         if 'ampacity_a' in (result := json.loads(message)))
            saved = http(base, f'/api/projects/{project}/runs/{rated["run"]}')
            assert math.isclose(rated['ampacity_a'], saved['summary']['ampacity']['value_a'], abs_tol=.001)
            assert saved['by'] == 'agent'
            assert saved['inputs_sha256'] == http(base, '/api/projects/' + project)['inputs_sha256']
            return {'content': '新校核已保存。'}, 'stop'
        MockProvider.scheme.extend([run_tool, read_rating])
        send(page, composer, '', project)
        expect(page.get_by_text('新校核已保存。', exact=True)).to_be_visible()
        assert len(http(base, '/api/projects/' + project)['runs']) == 3
        print('PASS current-input Agent shortcut runs the real solver and persists traceable evidence', flush=True)
    assert not errors, errors
    assert not MockProvider.scheme, 'mock responses left unconsumed'
    page.close()


def manual_without_provider(browser, base):
    project = seed(base, history=False)
    page = browser.new_page(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True,
                            reduced_motion='reduce')
    page.set_default_timeout(35000)
    launch(page, base, project)
    with page.expect_response(lambda r: r.url.endswith('/api/ops/run.rate') and r.request.method == 'POST') as done:
        page.get_by_role('button', name='运行校核', exact=True).click()
    assert math.isclose(done.value.json()['summary']['ampacity']['value_a'], 918.6258, abs_tol=.15)
    expect(page.get_by_text('918.6', exact=True).first).to_be_visible()
    handoff(page, project)
    if ARGS.require_scope:
        expect(page.get_by_text(re.compile('尚未配置模型，可以继续'))).to_be_visible()
        expect(page.get_by_role('button', name='发送', exact=True)).to_be_disabled()
        page.get_by_role('link', name='手动使用工作台').click()
        expect(page).to_have_url(re.compile('/p/' + re.escape(project) + r'\?.*run='))
        expect(page.get_by_text('918.6', exact=True).first).to_be_visible()
    else:
        expect(page.get_by_text(re.compile('模型未配置，Agent 暂时不能干活'))).to_be_visible()
    page.close()
    print('PASS provider-free 390px manual engineering works and Agent says model unconfigured', flush=True)


if __name__ == '__main__':
    assert (STUDIO / 'dist' / 'index.html').is_file(), 'Run npm run build in Studio first.'
    server = ThreadingHTTPServer(('127.0.0.1', 0), MockProvider)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as playwright:
            with playwright.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),
                                           args=['--no-sandbox', '--disable-dev-shm-usage',
                                                 '--enable-unsafe-swiftshader']) as browser:
                with host(server.server_port) as base:
                    configured(browser, base)
                with host() as base:
                    manual_without_provider(browser, base)
    finally:
        server.shutdown()
        server.server_close()
