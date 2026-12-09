"""Verify a real standalone Studio ZIP through its public launcher and maintenance CLI.

Uses a new workspace and the shipped interpreters. This checks installation and
recovery, not network isolation, browser layout or engineering approval.
"""
from __future__ import annotations

import argparse
from contextlib import contextmanager
from hashlib import md5, sha256
import json
import math
import os
from pathlib import Path
import re
import shutil
import signal
import socket
import stat
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
from urllib.request import ProxyHandler, Request, build_opener
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts.release_native import GRAPHICS_PACKAGES, ROOT_LIBRARIES, SYSTEM_LIBRARIES
from scripts.release_node_runtime import isolated_environment
from scripts.release_runtime_verification import assert_no_system_interpreters
from scripts.release_support import MANIFEST, atomic_json, digest, safe_relative, utf8_output
from scripts.studio_release_support import METADATA, studio_manifest


def require(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError(message)


def json_file(path: Path) -> dict:
    value = json.loads(path.read_text('utf-8'))
    require(isinstance(value, dict), f'Expected a JSON object: {path.name}')
    return value


def complete(value: dict) -> None:
    require('validation_scope' not in value and value.get('complete_release', True) is not False,
            'Partial validation fixtures cannot pass the standalone release gate.')


def verify_native(root: Path, bundle: dict) -> None:
    """Require the builder's package/checksum/license proof; never query or repair the install host's dpkg."""
    if bundle['target']['platform'] != 'linux':
        return
    declared = bundle.get('native_runtime')
    require(isinstance(declared, dict) and declared.get('manifest') == 'runtime/native-manifest.json',
            'Linux release lacks the normal native-runtime provenance manifest.')
    native = json_file(root / declared['manifest'])
    complete(native)
    require(native.get('format') == 'cablesim.native-runtime/1' and native.get('platform') == 'linux'
            and native.get('architecture') == 'x86_64'
            and native.get('minimum_glibc') == declared.get('minimum_glibc')
            and native.get('build_distribution', {}).get('id') in {'ubuntu', 'debian'},
            'Linux native-runtime provenance is incomplete.')
    libraries = native.get('libraries', [])
    names = {row['soname'] for row in libraries}
    require(set(ROOT_LIBRARIES) <= names and len(names) == len(libraries), 'Native library roots are incomplete.')
    for row in libraries:
        name, relative = row['soname'], row['path']
        require(name in GRAPHICS_PACKAGES and relative == 'runtime/linux-libs/' + name
                and row.get('package', '').split(':')[0] == GRAPHICS_PACKAGES[name]
                and row.get('architecture') == 'amd64'
                and all(row.get(key) for key in ('package_version', 'source_package', 'source_version')),
                'Native library has no supported dpkg package identity: ' + name)
        record = bundle['files'].get(relative)
        require(record is not None and row['sha256'] == record['sha256'] and row['size_bytes'] == record['size_bytes']
                and md5((root / relative).read_bytes(), usedforsecurity=False).hexdigest() == row.get('package_md5'),
                'Native package checksum does not match the shipped bytes: ' + name)
        require(bool(row.get('license_paths')) and all(path in bundle['files'] for path in row['license_paths'])
                and set(row.get('needed', [])) <= names | SYSTEM_LIBRARIES,
                'Native dependency or license closure is incomplete: ' + name)


def extract_verified(archive: Path, receipt_path: Path, destination: Path, expected_commit: str) -> tuple[Path, dict]:
    receipt = json_file(receipt_path)
    complete(receipt)
    require(re.fullmatch(r'[a-f0-9]{40}', expected_commit) is not None, 'Expected a full Git commit SHA.')
    require(receipt.get('sha256') == digest(archive) and receipt.get('size_bytes') == archive.stat().st_size,
            'Archive does not match its build receipt.')
    require(receipt.get('git_commit') == expected_commit, 'Build receipt is for a different Git commit.')
    with zipfile.ZipFile(archive) as source:
        seen = set()
        for member in source.infolist():
            path = safe_relative(member.filename)
            identity = str(path).casefold() if os.name == 'nt' else str(path)
            require(path.parts[0] == 'CableStudio' and len(path.parts) > 1 and identity not in seen
                    and stat.S_IFMT(member.external_attr >> 16) in {0, stat.S_IFREG},
                    'Archive contains an unexpected, duplicate or non-file member: ' + member.filename)
            seen.add(identity)
        source.extractall(destination)
    root = destination / 'CableStudio'
    bundle = studio_manifest(root)
    complete(bundle)
    require(bundle['git_commit'] == expected_commit and bundle['build_id'] == receipt.get('build_id')
            and bundle['target'] == receipt.get('target'), 'Receipt and immutable manifest identify different builds.')
    actual = {path.relative_to(root).as_posix() for path in root.rglob('*') if path.is_file()}
    require(actual == set(bundle['files']) | {MANIFEST}, 'Archive contains files absent from its immutable manifest.')
    complete(json_file(root / METADATA))
    verify_native(root, bundle)
    return root, bundle


def inventory(root: Path) -> dict[str, str]:
    result = {}
    for path in sorted(root.rglob('*')):
        require(not path.is_symlink(), 'Unexpected link in the isolated workspace.')
        result[path.relative_to(root).as_posix()] = 'directory' if path.is_dir() else digest(path)
    return result


def child_environment(caller: Path) -> dict[str, str]:
    environment = isolated_environment()
    commands = caller / 'commands'
    commands.mkdir()
    paths = [str(commands)]
    if os.name == 'nt':
        paths.append(str(Path(os.environ['SystemRoot']) / 'System32'))
    else:
        chmod = shutil.which('chmod')
        require(chmod is not None, 'The shell launcher needs the OS chmod command.')
        (commands / 'chmod').symlink_to(chmod)
    environment.update(PATH=os.pathsep.join(paths), PIP_NO_INDEX='1', PYTHONUTF8='1', PYTHONDONTWRITEBYTECODE='1')
    assert_no_system_interpreters(environment)
    return environment


class Gate:
    def __init__(self, root: Path, caller: Path, output: Path, result: dict):
        self.root, self.caller, self.output, self.result = root, caller, output, result
        caller.mkdir()
        self.home = caller / 'workspace'
        self.lock = caller / '.workspace.studio-lock'
        self.environment = child_environment(caller)
        self.opener = build_opener(ProxyHandler({}))
        self.port = 0

    def record(self, name: str, **details) -> None:
        self.result['checks'].append({'name': name, **details})
        atomic_json(self.output / 'result.json', self.result)
        print(name, flush=True)

    def command(self, arguments: list[str]) -> list[str]:
        if os.name == 'nt':
            # A fixed relative script token avoids cmd.exe's nested absolute-path quotes.
            return [str(Path(os.environ['SystemRoot']) / 'System32/cmd.exe'), '/d', '/c',
                    os.path.relpath(self.root / 'start.cmd', self.caller), *arguments]
        return ['/bin/sh', str(self.root / 'start.sh'), *arguments]

    def run(self, label: str, arguments: list[str], *, refused: bool = False) -> str:
        process = subprocess.run(self.command(arguments), cwd=self.caller, env=self.environment,
                                 stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding='utf-8',
                                 errors='replace', timeout=600)
        (self.output / (label + '.log')).write_text(process.stdout + '\nSTDERR:\n' + process.stderr, encoding='utf-8')
        require((process.returncode != 0) if refused else process.returncode == 0,
                f'{label}: unexpected exit {process.returncode}; see {label}.log')
        if refused:
            require('WORKSPACE_SNAPSHOT_INVALID' in process.stderr and 'SHA-256' in process.stderr,
                    label + ': the command failed for a reason other than the wrong snapshot digest.')
        return process.stdout

    def request(self, path: str, body: dict | None = None, *, timeout: int = 90):
        require(path.startswith('/api/') or path == '/', 'Unexpected application URL.')
        data = None if body is None else json.dumps(body).encode()
        request = Request(f'http://127.0.0.1:{self.port}{path}', data=data,
                          headers={'Content-Type': 'application/json'} if data is not None else {})
        with self.opener.open(request, timeout=timeout) as response:
            raw = response.read()
            return json.loads(raw) if 'application/json' in response.headers.get('Content-Type', '') else raw

    def owner_pid(self) -> int:
        owner = json_file(self.lock)
        require(owner.get('schema') == 'cablesim.studio.workspace-lock/1'
                and owner.get('host') == socket.gethostname() and type(owner.get('pid')) is int
                and owner['pid'] > 0, 'The isolated host has no valid workspace owner.')
        return owner['pid']

    @contextmanager
    def running(self, label: str):
        with socket.socket() as probe:
            probe.bind(('127.0.0.1', 0))
            self.port = probe.getsockname()[1]
        options = {'creationflags': subprocess.CREATE_NEW_PROCESS_GROUP} if os.name == 'nt' else {'start_new_session': True}
        with (self.output / (label + '.log')).open('w', encoding='utf-8') as log:
            process = subprocess.Popen(self.command(['--home', 'workspace', '--port', str(self.port), '--no-browser']),
                                       cwd=self.caller, env=self.environment, stdin=subprocess.DEVNULL,
                                       stdout=log, stderr=subprocess.STDOUT, **options)
            node_pid = None
            try:
                deadline = time.monotonic() + 180
                while True:
                    require(process.poll() is None, label + ': launcher exited before startup.')
                    require(time.monotonic() < deadline, label + ': startup timed out.')
                    try:
                        status = self.request('/api/status', timeout=2)
                        require(Path(status['home']).resolve() == self.home.resolve(), 'Service owns a different workspace.')
                        require(status['agent']['configured'] is False, 'Acceptance unexpectedly inherited model credentials.')
                        node_pid = self.owner_pid()
                        break
                    except OSError:
                        time.sleep(.2)
                yield
            finally:
                try:
                    if node_pid is None and self.lock.exists():
                        node_pid = self.owner_pid()
                    require(process.poll() is None, label + ': launcher exited before the requested stop.')
                    if os.name == 'nt' and node_pid:
                        # Node owns its own console group. Notify it without terminating
                        # cmd.exe before Python can observe a clean child exit.
                        os.kill(node_pid, signal.CTRL_BREAK_EVENT)
                    else:
                        process.send_signal(signal.CTRL_BREAK_EVENT if os.name == 'nt' else signal.SIGTERM)
                    require(process.wait(timeout=45) == 0, label + ': launcher did not stop cleanly.')
                    require(not self.lock.exists(), label + ': workspace lock was not released.')
                except BaseException:
                    # Cleanup after failure can never turn a failed gate into success.
                    if os.name == 'nt':
                        subprocess.run(['taskkill', '/PID', str(process.pid), '/T', '/F'], stdout=subprocess.DEVNULL,
                                       stderr=subprocess.DEVNULL, check=False)
                    else:
                        for pid in (node_pid, process.pid):
                            if pid:
                                try:
                                    os.killpg(pid, signal.SIGKILL)
                                except ProcessLookupError:
                                    pass
                    process.wait(timeout=10)
                    raise

    def exercise(self, bundle: dict) -> None:
        checked = self.run('check', ['--home', 'workspace', '--check'])
        require(json.loads(checked.strip().splitlines()[-1]).get('build_id') == bundle['build_id'], 'Check returned another build.')
        self.record('public-check', system_interpreters=assert_no_system_interpreters(self.environment))
        title = 'Studio installation acceptance'
        with self.running('first-start'):
            require(b'<!doctype html>' in self.request('/').lower(), 'Built Studio page was not served.')
            evidence = self.request('/api/validation-evidence')
            require(evidence['execution'] == 'not_run' and evidence['approval'] == 'not_assessed'
                    and evidence['counts']['plugins'] > 0 and evidence['counts']['capabilities'] > 0,
                    'Method evidence lost its declaration-only boundary.')
            available = set()
            for plugin in evidence['plugins']:
                for capability in plugin['capabilities']:
                    for reference in capability['references']:
                        for file in reference['files']:
                            if file['status'] == 'available':
                                require(bundle['files'][file['path']]['sha256'] == file['sha256'], 'Evidence bytes differ from the payload.')
                                available.add(file['path'])
                            elif file['status'] == 'ambiguous':
                                available.update(file['candidates'])
            require(available == set(json_file(self.root / METADATA)['evidence_files']), 'Packaged method evidence was lost or reinterpreted.')
            atomic_json(self.output / 'method-evidence.json', evidence)
            project = self.request('/api/ops/project.create', {'name': title, 'model_id': 'system.yjq02-110kv-800'})['meta']['id']
            self.request('/api/ops/conditions.set', {'project': project, 'soil_thermal_resistivity': 1.2, 'current_a': 600})
            result = self.request('/api/ops/run.rate', {'project': project})
            amperes = result.get('summary', {}).get('ampacity', {}).get('value_a')
            require(result['status'] == 'succeeded' and result['plugin_id'] == 'cablesim.iec60287'
                    and isinstance(amperes, (int, float)) and math.isfinite(amperes) and amperes > 0,
                    'The real algebraic rating did not produce a finite saved result.')
            exported = self.request('/api/ops/report.export', {'project': project, 'run': result['id']})
            report = self.request(exported['url'])
            require(result['request_sha256'].encode() in report and b'<html' in report.lower(), 'Report has no saved-run provenance.')
            (self.output / 'calculation.html').write_bytes(report)
            atomic_json(self.output / 'run.json', result)
            self.record('public-start-rating-report', project=project, run=result['id'], ampacity_a=amperes,
                        report_sha256=sha256(report).hexdigest(), evidence_files=len(available))
        snapshot = json.loads(self.run('snapshot', ['workspace', 'snapshot', '--home=workspace', '--output', 'checkpoint']))
        require(Path(snapshot['source']) == self.caller / 'checkpoint' and snapshot['libraryVersion'] == 1, 'Snapshot is incomplete.')
        verified = json.loads(self.run('verify', ['workspace', 'verify', '--source', 'checkpoint', '--sha256', snapshot['sha256']]))
        require(verified['sha256'] == snapshot['sha256'], 'Snapshot verification changed identity.')
        with self.running('change-before-restore'):
            self.request('/api/ops/project.rename', {'project': project, 'name': 'Changed after snapshot'})
        before = inventory(self.home)
        wrong = ('0' if snapshot['sha256'][0] != '0' else '1') + snapshot['sha256'][1:]
        self.run('wrong-digest-verify', ['workspace', 'verify', '--source', 'checkpoint', '--sha256', wrong], refused=True)
        self.run('wrong-digest-restore', ['workspace', 'restore', '--home', 'workspace', '--source', 'checkpoint',
                                       '--sha256', wrong, '--confirm-replace'], refused=True)
        require(inventory(self.home) == before, 'Rejected restore modified the workspace.')
        restored = json.loads(self.run('restore', ['workspace', 'restore', '--home', 'workspace', '--source', 'checkpoint',
                                                  '--sha256', snapshot['sha256'], '--confirm-replace']))
        previous = Path(restored['previousHome'])
        require(previous.parent == self.caller and previous != self.home and inventory(previous) == before,
                'Restore did not retain the complete preceding workspace.')
        require(Path(restored['home']) == self.home and inventory(self.home) == inventory(self.caller / 'checkpoint/data'),
                'Restored files differ from the verified snapshot.')
        atomic_json(self.output / 'snapshot.json', snapshot)
        atomic_json(self.output / 'restore.json', restored)
        with self.running('after-restore'):
            recovered = self.request(f"/api/projects/{project}/runs/{result['id']}")
            require(recovered == result and self.request(exported['url']) == report, 'Saved result or report changed after recovery.')
            require(self.request(f'/api/projects/{project}')['meta']['name'] == title, 'Project changes were not rolled back.')
        self.record('snapshot-verify-reject-restore-restart', files=snapshot['files'], bytes=snapshot['bytes'],
                    snapshot_sha256=snapshot['sha256'], previous_workspace_retained=True)


def verify(archive: Path, receipt: Path, output: Path, expected_commit: str) -> int:
    output.mkdir(parents=True, exist_ok=False)
    result = {'status': 'failed', 'scope': 'Standalone ZIP installation, real algebraic rating and complete workspace recovery',
              'network_isolation': 'not_tested', 'browser_layout': 'not_tested', 'engineering_approval': 'not_assessed', 'checks': []}
    try:
        with TemporaryDirectory(prefix='studio-install-', dir=output.parent) as temporary:
            work = Path(temporary).resolve()
            root, bundle = extract_verified(archive, receipt, work / 'program', expected_commit)
            result.update(git_commit=bundle['git_commit'], build_id=bundle['build_id'], archive_sha256=digest(archive), target=bundle['target'])
            gate = Gate(root, work / 'caller', output, result)
            gate.record('verified-archive-and-payload', files=len(bundle['files']))
            gate.exercise(bundle)
            result['status'] = 'passed'
    except Exception as error:
        result['status'] = 'failed'
        result['error'] = f'{type(error).__name__}: {error}'
        print(result['error'], file=sys.stderr)
    finally:
        atomic_json(output / 'result.json', result)
    return 0 if result['status'] == 'passed' else 1


def main() -> int:
    utf8_output()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive', type=Path, required=True)
    parser.add_argument('--receipt', type=Path, help='Defaults to the archive filename plus .json')
    parser.add_argument('--expected-commit', required=True)
    parser.add_argument('--output', type=Path, required=True, help='New directory for JSON evidence and command logs')
    args = parser.parse_args()
    return verify(args.archive.resolve(), (args.receipt or args.archive.with_suffix(args.archive.suffix + '.json')).resolve(),
                  args.output.resolve(), args.expected_commit)


if __name__ == '__main__':
    raise SystemExit(main())
