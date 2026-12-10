"""Standalone release contracts: complete sources, immutable payloads and real runtime boundaries."""
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import threading
from types import SimpleNamespace

import pytest

from scripts import build_studio_release as builder
from scripts import run_studio_release as launcher
from scripts import studio_release_support as support
from scripts.build_release import payload_files
from scripts.release_support import FORMAT, MANIFEST, target


def write(root, name, content="payload"):
    path = root / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")
    return path


def seal(root, **extra):
    value = {"format": FORMAT, "product": support.PRODUCT, "target": target(),
             "node_runtime": {"version": "24.22.3"}, "files": payload_files(root, platform_name=target()["platform"]), **extra}
    value["build_id"] = sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    write(root, MANIFEST, json.dumps(value))
    return value


@pytest.fixture
def package(tmp_path):
    root = tmp_path / "CableStudio"
    for name in ("studio/" + support.ENTRY, "studio/" + support.MAINTENANCE,
                 "studio/dist/index.html", "studio/package-lock.json", "requirements.lock",
                 "runtime/python-runtime.json", "runtime/node-runtime.json"):
        write(root, name)
    write(root, support.METADATA, json.dumps({"format": support.FORMAT, "entry": support.ENTRY,
                                            "maintenance": support.MAINTENANCE, "ui": "dist"}))
    seal(root)
    return root


def test_manifest_accepts_standalone_and_detects_tampered_entry(package):
    assert support.studio_manifest(package)["product"] == "cable-studio"
    write(package, "studio/" + support.ENTRY, "changed")
    with pytest.raises(RuntimeError, match="摘要不一致"):
        support.studio_manifest(package)


def test_manifest_rejects_other_product_and_missing_maintenance(package):
    (package / MANIFEST).unlink()
    seal(package, product="fusion")
    with pytest.raises(RuntimeError, match="独立发行包"):
        support.studio_manifest(package)
    (package / MANIFEST).unlink()
    (package / "studio" / support.MAINTENANCE).unlink()
    seal(package)
    with pytest.raises(RuntimeError, match="独立发行包"):
        support.studio_manifest(package)


def test_manifest_rejects_other_entry_even_if_correctly_rehashed(package):
    (package / MANIFEST).unlink()
    write(package, support.METADATA, json.dumps({"format": support.FORMAT, "entry": "fusion/server.ts",
                                              "maintenance": support.MAINTENANCE, "ui": "dist"}))
    seal(package)
    with pytest.raises(RuntimeError, match="运行入口"):
        support.studio_manifest(package)


def test_workspace_and_program_must_not_contain_each_other(tmp_path):
    root = tmp_path / "program"
    for home in (root, root / "data", tmp_path):
        with pytest.raises(RuntimeError, match="相互独立"):
            support.workspace_home(root, home)
    assert support.workspace_home(root, tmp_path / "workspace") == tmp_path / "workspace"


def test_runtime_environment_binds_paths_and_keeps_only_explicit_model_credentials(tmp_path):
    root, home = tmp_path / "program", tmp_path / "workspace"
    environment = support.runtime_environment(root, home, 8300, {
        "PATH": "/normal/bin", "HOME": "/user", "NODE_OPTIONS": "--import=/donor/inject.js",
        "NODE_PATH": "/donor/modules", "PYTHONHOME": "/donor/python", "CABLESIM_DB": "/donor/db",
        "CABLE_STUDIO_PYTHON": "/donor/python", "CABLE_STUDIO_HOME": "/donor/workspace",
        "CABLE_STUDIO_MODEL_API_KEY": "test-key", "CABLE_STUDIO_MODEL_ID": "chosen-model",
        "DEEPSEEK_API_KEY": "second-test-key", "UNRELATED_PROVIDER_KEY": "not-forwarded",
        "HTTPS_PROXY": "http://proxy:8080", "LD_LIBRARY_PATH": "/donor/libs",
        "CABLESIM_CONTROL_PLANE_URL": "https://control.example/api",
        "CABLESIM_OIDC_ISSUER": "https://auth.example",
        "CABLESIM_OIDC_CLIENT_ID": "workbench",
        "CABLESIM_OIDC_AUDIENCE": "workbench",
        "CABLESIM_OIDC_SCOPE": "openid profile",
        "CABLESIM_OIDC_REDIRECT_URI": "http://127.0.0.1:8300/auth/callback",
        "CABLESIM_OIDC_CLIENT_SECRET": "never-forward",
    })
    assert environment["CABLE_STUDIO_HOME"] == str(home)
    assert environment["CABLE_STUDIO_PORT"] == "8300"
    assert environment["CABLE_STUDIO_PYTHON"] == str(launcher.python_path(root))
    assert environment["CABLE_STUDIO_MODEL_API_KEY"] == "test-key"
    assert environment["DEEPSEEK_API_KEY"] == "second-test-key"
    assert environment["HTTPS_PROXY"] == "http://proxy:8080"
    assert environment["PIP_NO_INDEX"] == "1"
    assert support.ACCOUNT_ENVIRONMENT <= environment.keys()
    assert environment["CABLESIM_CONTROL_PLANE_URL"] == "https://control.example/api"
    assert environment["CABLESIM_OIDC_REDIRECT_URI"] == "http://127.0.0.1:8300/auth/callback"
    assert "CABLESIM_OIDC_CLIENT_SECRET" not in environment
    assert not {"NODE_OPTIONS", "NODE_PATH", "PYTHONHOME", "CABLESIM_DB", "UNRELATED_PROVIDER_KEY", "LD_LIBRARY_PATH"} & environment.keys()
    with pytest.raises(RuntimeError, match="端口"):
        support.runtime_environment(root, home, 0)


def test_source_closure_includes_maintenance_python_skills_and_sealed_sources(tmp_path):
    for name in builder.SUPPORT:
        write(tmp_path, "scripts/" + name, "")
    write(tmp_path, "studio/host/server.ts", "import {zip} from 'fflate'; import '../shared/types.ts';")
    write(tmp_path, "studio/scripts/workspace.ts", "import '../host/snapshot.ts';")
    write(tmp_path, "studio/host/snapshot.ts", "import {readFile} from 'node:fs'; import Database from 'better-sqlite3';")
    for name in ("studio/shared/types.ts", "studio/core/studio_core/__init__.py", "studio/skills/report/SKILL.md",
                 "studio/host/cad-data.json", "studio/README.md", "backend/kernel/catalogue_core/runner.py",
                 "plugins/example/plugin.json", "plugin-spec/schema.json", "cablesim_sdk/model.py", "design/tokens.css"):
        write(tmp_path, name, "")
    write(tmp_path, "studio/fusion/server.ts", "not shipped")
    write(tmp_path, "studio/ui/development.ts", "not shipped")
    write(tmp_path, "tests/evidence.py", "raise RuntimeError('read only evidence')")
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    subprocess.run(["git", "add", "."], cwd=tmp_path, check=True)
    files, dependencies = builder.studio_sources(tmp_path)
    assert dependencies == {"fflate", "better-sqlite3"}
    assert {"studio/host/snapshot.ts", "studio/core/studio_core/__init__.py", "studio/skills/report/SKILL.md",
            "backend/kernel/catalogue_core/runner.py", "plugins/example/plugin.json", "studio/host/cad-data.json"} <= set(files)
    assert not {"studio/fusion/server.ts", "studio/ui/development.ts"} & set(files)
    files, _ = builder.studio_sources(tmp_path, evidence_files=["tests/evidence.py"])
    assert "tests/evidence.py" in files
    write(tmp_path, "tests/untracked.py", "")
    with pytest.raises(RuntimeError, match="Git 跟踪"):
        builder.studio_sources(tmp_path, evidence_files=["tests/untracked.py"])
    with pytest.raises(RuntimeError, match="不安全"):
        builder.studio_sources(tmp_path, evidence_files=["../outside.py"])
    write(tmp_path, "studio/host/snapshot.ts", "import './untracked.ts';")
    write(tmp_path, "studio/host/untracked.ts", "")
    with pytest.raises(RuntimeError, match="Git 跟踪"):
        builder.studio_sources(tmp_path)


def test_validation_sources_preserve_ambiguous_references_without_executing_evidence(tmp_path):
    node = shutil.which("node")
    if not node:
        pytest.skip("The standalone build gate supplies the pinned Node runtime")
    supports_typescript = subprocess.check_output([node, "-p", "Boolean(process.features.typescript)"], text=True).strip()
    if supports_typescript != "true":
        pytest.skip("The standalone build gate requires Node with native TypeScript support")
    source = Path(__file__).resolve().parents[1]
    for name in ("studio/host/validation-evidence.ts", "studio/host/core.ts", "studio/shared/validation-evidence.ts"):
        write(tmp_path, name, (source / name).read_text("utf-8"))
    write(tmp_path, "studio/package.json", '{"type":"module"}')
    plugin = "cablesim.evidence-example"
    manifest_path = f"plugins/{plugin}/plugin.json"
    write(tmp_path, "plugins/registry.json", json.dumps({"schema_version": "cablesim.catalog/2", "plugins": [
        {"plugin_id": plugin, "version": "1.0.0", "manifest": manifest_path, "release_digest": "a" * 64}]}))
    write(tmp_path, manifest_path, json.dumps({"schema": "cablesim.plugin/2", "id": plugin, "version": "1.0.0", "capabilities": [
        {"id": "reference", "title": "Reference", "validation": {"level": "interface-tested", "cases": [
            "tests/example.py", "tests/both.py", "tests/missing.py"]}}]}))
    expected = [f"plugins/{plugin}/tests/both.py", "tests/both.py", "tests/example.py"]
    for name in expected:
        write(tmp_path, name, "raise RuntimeError('evidence must never be executed during packaging')")
    assert builder.validation_sources(tmp_path, Path(node)) == expected
    (tmp_path / "plugins/registry.json").unlink()
    with pytest.raises(RuntimeError, match="打包已停止"):
        builder.validation_sources(tmp_path, Path(node))


def test_ui_requires_standalone_entry_and_rejects_symlinks(tmp_path):
    write(tmp_path, "fusion.html")
    write(tmp_path, "assets/main.js")
    write(tmp_path, "assets/main.css")
    with pytest.raises(RuntimeError, match="npm run build"):
        builder.validate_ui(tmp_path)
    write(tmp_path, "index.html")
    builder.validate_ui(tmp_path)
    try:
        (tmp_path / "linked.js").symlink_to(tmp_path / "assets/main.js")
    except OSError:
        pytest.skip("host does not permit symlinks")
    with pytest.raises(RuntimeError, match="符号链接"):
        builder.validate_ui(tmp_path)


def test_native_sqlite_failure_is_not_an_import_success(monkeypatch, tmp_path):
    def fail(command, **kwargs):
        assert "new Database(':memory:')" in command[3]
        assert "await import('@earendil-works/pi-coding-agent')" in command[3]
        assert kwargs['env']['PI_OFFLINE'] == '1'
        assert kwargs['env']['PI_TELEMETRY'] == '0'
        raise subprocess.CalledProcessError(1, command, stderr="ERR_DLOPEN_FAILED: incompatible Node ABI")
    monkeypatch.setattr(support.subprocess, "run", fail)
    with pytest.raises(RuntimeError, match="incompatible Node ABI"):
        support.verify_node_modules(tmp_path / "node", tmp_path)


def test_offline_prepare_uses_only_locked_wheels_and_never_records_keys(package, monkeypatch, tmp_path):
    events = []
    monkeypatch.setenv("CABLE_STUDIO_MODEL_API_KEY", "not-on-disk")
    monkeypatch.setattr(launcher, "native_runtime_policy", lambda root: None)
    monkeypatch.setattr(launcher, "node_runtime_policy", lambda root: None)
    monkeypatch.setattr(launcher, "windows_path_policy", lambda *a, **kw: None)
    monkeypatch.setattr(launcher, "windows_long_paths_enabled", lambda: True)
    monkeypatch.setattr(launcher.release_node_runtime, "installed_node", lambda root: root / "node")
    monkeypatch.setattr(launcher.release_node_runtime, "inspect_runtime", lambda node: {
        "version": "24.22.3", "platform": target()["platform"], "arch": "x64", "typescript": "strip"})
    monkeypatch.setattr(launcher.release_python_runtime, "installed_base_python", lambda root: root / "python")
    def create(root, environment):
        python = launcher.python_path(root)
        python.parent.mkdir(parents=True)
        python.write_bytes(b"test interpreter")
    monkeypatch.setattr(launcher.release_python_runtime, "create_environment", create)
    monkeypatch.setattr(launcher.subprocess, "run", lambda command, **kwargs: events.append(command))
    monkeypatch.setattr(launcher, "verify_node_modules", lambda *args: {"node": "24.22.3", "abi": "137", "sqlite": "tested"})
    def core(root, environment):
        assert environment["CABLE_STUDIO_MODEL_API_KEY"] == "not-on-disk"
        events.append("core ping")
    monkeypatch.setattr(launcher, "verify_python_core", core)
    home = tmp_path / "workspace"
    launcher.prepare(package, home, 8200)
    install = next(command for command in events if isinstance(command, list) and "install" in command)
    assert {"--no-index", "--require-hashes", "--no-cache-dir"} <= set(install)
    assert install[-1] == str(package / "requirements.lock")
    assert "not-on-disk" not in (package / ".studio-install.json").read_text()
    assert not home.exists()
    events.clear()
    launcher.prepare(package, home, 8200)
    assert events == ["core ping"]


def test_busy_port_is_refused_before_start():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as occupied:
        occupied.bind(("127.0.0.1", 0))
        occupied.listen()
        with pytest.raises(RuntimeError, match="已被占用"):
            launcher.check_port(occupied.getsockname()[1])


def test_readiness_checks_the_actual_workspace(tmp_path):
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.end_headers()
            self.wfile.write(json.dumps({"home": str(tmp_path)}).encode())
        def log_message(self, *args):
            pass
    class Process:
        def poll(self):
            return None
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    worker = threading.Thread(target=server.serve_forever, daemon=True)
    worker.start()
    try:
        assert launcher.wait_ready(Process(), server.server_port, tmp_path).endswith(f":{server.server_port}/")
        with pytest.raises(RuntimeError, match="未在启动时限"):
            launcher.wait_ready(Process(), server.server_port, tmp_path / "another", timeout=0.05)
    finally:
        server.shutdown()
        server.server_close()
        worker.join()


def test_launchers_only_bootstrap_with_the_shipped_interpreter(tmp_path):
    builder.write_launchers(tmp_path)
    posix = (tmp_path / "start.sh").read_text()
    windows = (tmp_path / "start.cmd").read_text()
    assert 'runtime/python/bin/python3.12' in posix
    assert 'scripts/run_studio_release.py' in posix
    assert 'runtime\\python\\python.exe' in windows
    assert 'scripts\\run_studio_release.py' in windows
    assert 'install_release.py' not in posix + windows


def test_workspace_dispatch_preserves_arguments_and_uses_bundled_node(tmp_path, monkeypatch):
    root, home = tmp_path / 'program', tmp_path / 'workspace'
    prepared = []
    commands = []
    environment = {'bound': 'environment', 'CABLE_STUDIO_HOME': str(home)}
    monkeypatch.setattr(launcher, 'prepare', lambda app, directory, port: (prepared.append((app, directory, port)), environment))
    monkeypatch.setattr(launcher.release_node_runtime, 'installed_node', lambda app: app / 'runtime/node/bin/node')
    def run(command, **kwargs):
        commands.append((command, kwargs))
        return subprocess.CompletedProcess(command, 7)
    monkeypatch.setattr(launcher.subprocess, 'run', run)
    arguments = ['restore', '--home', str(home), '--source', 'saved snapshot', '--sha256', 'a' * 64, '--confirm-replace']
    assert launcher.workspace_command(root, arguments) == 7
    assert prepared == [(root, home, 8200)]
    assert commands == [([str(root / 'runtime/node/bin/node'), str(root / 'studio/scripts/workspace.ts'), *arguments],
                         {'cwd': Path.cwd(), 'env': environment})]


@pytest.mark.parametrize('home_arguments', [['--home', 'workspace'], ['--home=workspace']])
@pytest.mark.parametrize('command_name,path_option', [('restore', '--source'), ('snapshot', '--output')])
def test_workspace_relative_paths_are_resolved_from_the_callers_directory(tmp_path, monkeypatch, home_arguments, command_name, path_option):
    root = tmp_path / 'program'
    caller = tmp_path / 'caller'
    caller.mkdir()
    monkeypatch.chdir(caller)
    prepared = []
    def prepare(app, home, port):
        canonical = support.workspace_home(app, home)
        prepared.append(canonical)
        return {}, {'CABLE_STUDIO_HOME': str(canonical)}
    monkeypatch.setattr(launcher, 'prepare', prepare)
    monkeypatch.setattr(launcher.release_node_runtime, 'installed_node', lambda app: app / 'runtime/node/bin/node')
    normalized = ['--home', str(caller / 'workspace')] if len(home_arguments) == 2 else ['--home=' + str(caller / 'workspace')]
    def run(command, **kwargs):
        assert kwargs['cwd'] == caller
        assert (kwargs['cwd'] / 'workspace').resolve() == Path(kwargs['env']['CABLE_STUDIO_HOME'])
        assert command[2:] == [command_name, *normalized, path_option, 'checkpoint']
        assert (kwargs['cwd'] / command[command.index(path_option) + 1]).resolve() == caller / 'checkpoint'
        return subprocess.CompletedProcess(command, 0)
    monkeypatch.setattr(launcher.subprocess, 'run', run)
    assert launcher.workspace_command(root, [command_name, *home_arguments, path_option, 'checkpoint']) == 0
    assert prepared == [caller / 'workspace']


def test_workspace_forwards_the_same_expanded_home_it_validated(tmp_path, monkeypatch):
    validated = []
    def prepare(root, home, port):
        canonical = support.workspace_home(root, home)
        validated.append(canonical)
        return {}, {'CABLE_STUDIO_HOME': str(canonical)}
    monkeypatch.setattr(launcher, 'prepare', prepare)
    monkeypatch.setattr(launcher.release_node_runtime, 'installed_node', lambda app: app / 'node')
    def run(command, **kwargs):
        assert command[3:5] == ['--home', str(Path.home() / 'studio-maintenance-test')]
        assert Path(command[4]) == validated[0]
        return subprocess.CompletedProcess(command, 0)
    monkeypatch.setattr(launcher.subprocess, 'run', run)
    assert launcher.workspace_command(tmp_path / 'program', ['snapshot', '--home', '~/studio-maintenance-test', '--output', 'checkpoint']) == 0


def test_windows_console_break_waits_for_host_shutdown_before_restoring_handlers(tmp_path, monkeypatch):
    # Exercise the Windows control-flow contract on every CI platform. An actual
    # Windows launch is still required to verify OS signal delivery to Node.
    root, home = tmp_path / 'program', tmp_path / 'workspace'
    events, handlers = [], {}
    signal_break = 21
    control_break = 1
    process_group = 512
    monkeypatch.setattr(launcher, 'os', SimpleNamespace(name='nt'))
    monkeypatch.setattr(launcher.signal, 'SIGBREAK', signal_break, raising=False)
    monkeypatch.setattr(launcher.signal, 'CTRL_BREAK_EVENT', control_break, raising=False)
    monkeypatch.setattr(launcher.subprocess, 'CREATE_NEW_PROCESS_GROUP', process_group, raising=False)
    monkeypatch.setattr(launcher, 'prepare', lambda *args: ({'build_id': 'build'}, {'CABLE_STUDIO_HOME': str(home)}))
    monkeypatch.setattr(launcher, 'check_port', lambda port: None)
    monkeypatch.setattr(launcher.release_node_runtime, 'installed_node', lambda app: app / 'node.exe')
    monkeypatch.setattr(launcher, 'wait_ready', lambda *args: 'http://127.0.0.1:8200/')
    originals = {number: object() for number in (launcher.signal.SIGINT, launcher.signal.SIGTERM, signal_break)}

    def register(number, handler):
        if callable(handler):
            handlers[number] = handler
        else:
            assert handler is originals[number]
            events.append(('restored', number))
        return originals[number]

    monkeypatch.setattr(launcher.signal, 'signal', register)

    class Process:
        returncode = None

        def poll(self):
            return self.returncode

        def send_signal(self, number):
            assert number == control_break
            events.append('host notified')

        def wait(self, timeout=None):
            if timeout is None:
                handlers[signal_break](signal_break, None)
                pytest.fail('Console break did not interrupt the launcher wait')
            assert timeout == 30
            events.append('host exited')
            self.returncode = 0
            return 0

    def spawn(command, **options):
        assert command == [str(root / 'node.exe'), str(root / 'studio' / support.ENTRY)]
        assert options == {'cwd': root, 'env': {'CABLE_STUDIO_HOME': str(home)}, 'creationflags': process_group}
        return Process()

    monkeypatch.setattr(launcher.subprocess, 'Popen', spawn)
    assert launcher.serve(root, home, 8200, open_browser=False) == 0
    assert set(handlers) == set(originals)
    assert events == ['host notified', 'host exited', *(('restored', number) for number in originals)]


@pytest.mark.skipif(os.name == 'nt', reason='POSIX graceful process signalling')
def test_shutdown_gives_host_time_to_finish_before_signalling_its_worker(tmp_path):
    # A Python process stands in for Node and its child for the computing core. The
    # worker records whether it was terminated before the host finished draining.
    worker = '''import pathlib,signal,sys,time
root=pathlib.Path(sys.argv[1])
def stop(*args):
    (root/'worker-order').write_text('after' if (root/'host-drained').exists() else 'before')
    raise SystemExit(0)
signal.signal(signal.SIGTERM,stop)
print('ready',flush=True)
while True: time.sleep(1)
'''
    host = '''import pathlib,signal,subprocess,sys,time
root=pathlib.Path(sys.argv[1])
child=subprocess.Popen([sys.executable,'-u','-c',sys.argv[2],str(root)],stdout=subprocess.PIPE,text=True)
child.stdout.readline()
def stop(*args):
    time.sleep(.1)
    (root/'host-drained').write_text('done')
    child.terminate()
    child.wait(timeout=5)
    raise SystemExit(0)
signal.signal(signal.SIGTERM,stop)
print('ready',flush=True)
while True: time.sleep(1)
'''
    process = subprocess.Popen([sys.executable, '-u', '-c', host, str(tmp_path), worker],
                               stdout=subprocess.PIPE, text=True, start_new_session=True)
    try:
        assert process.stdout.readline().strip() == 'ready'
        launcher.stop(process)
        assert process.returncode == 0
        assert (tmp_path / 'worker-order').read_text() == 'after'
    finally:
        if process.poll() is None:
            launcher.stop(process)
        process.stdout.close()
