"""Release-gate rejection contracts; synthetic envelopes are never full installation evidence."""
from hashlib import md5, sha256
import json
import os
from pathlib import Path
import signal
import socket
import stat
import subprocess
import sys
import time
import zipfile

import pytest

from scripts import verify_studio_installation as verifier
from scripts.build_release import payload_files
from scripts.release_support import FORMAT, MANIFEST, target
from scripts.studio_release_support import ENTRY, FORMAT as STUDIO_FORMAT, MAINTENANCE, METADATA, PRODUCT

COMMIT = 'a' * 40


def write(root, name, content):
    path = root / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content if isinstance(content, str) else json.dumps(content), encoding='utf-8')


def package(tmp_path, change=None, extra=None):
    """Only a metadata fixture: no executable runtime and no application results."""
    root = tmp_path / 'source' / 'CableStudio'
    for name in ('studio/' + ENTRY, 'studio/' + MAINTENANCE, 'studio/dist/index.html',
                 'studio/package-lock.json', 'requirements.lock', 'runtime/python-runtime.json',
                 'runtime/node-runtime.json', 'start.sh', 'start.cmd'):
        write(root, name, 'non-executable contract fixture')
    write(root, METADATA, {'format': STUDIO_FORMAT, 'entry': ENTRY, 'maintenance': MAINTENANCE, 'ui': 'dist', 'evidence_files': []})
    native = {'format': 'cablesim.native-runtime/1', 'platform': 'linux', 'architecture': 'x86_64',
              'build_distribution': {'id': 'ubuntu'}, 'minimum_glibc': '2.17', 'libraries': []}
    for name in verifier.ROOT_LIBRARIES:
        relative = 'runtime/linux-libs/' + name
        write(root, relative, 'synthetic library bytes')
        license_path = 'runtime/licenses/' + verifier.GRAPHICS_PACKAGES[name] + '/copyright'
        write(root, license_path, 'Synthetic license, not redistributed code')
        data = (root / relative).read_bytes()
        native['libraries'].append({'soname': name, 'path': relative, 'package': verifier.GRAPHICS_PACKAGES[name],
                                    'architecture': 'amd64', 'package_version': '1', 'source_package': 'source',
                                    'source_version': '1', 'package_md5': md5(data, usedforsecurity=False).hexdigest(),
                                    'sha256': sha256(data).hexdigest(), 'size_bytes': len(data), 'needed': [],
                                    'license_paths': [license_path]})
    write(root, 'runtime/native-manifest.json', native)
    bundle = {'format': FORMAT, 'product': PRODUCT, 'target': target(), 'git_commit': COMMIT,
              'native_runtime': {'manifest': 'runtime/native-manifest.json', 'minimum_glibc': '2.17'}}
    if change:
        change(root, bundle, native)
    bundle['files'] = payload_files(root, platform_name=target()['platform'])
    bundle['build_id'] = sha256(json.dumps(bundle, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
    write(root, MANIFEST, bundle)
    archive = tmp_path / 'CableStudio.zip'
    with zipfile.ZipFile(archive, 'w') as output:
        for path in root.rglob('*'):
            if path.is_file():
                output.write(path, 'CableStudio/' + path.relative_to(root).as_posix())
        if extra:
            output.writestr(*extra)
    receipt = archive.with_suffix('.zip.json')
    write(tmp_path, receipt.name, {'sha256': verifier.digest(archive), 'size_bytes': archive.stat().st_size,
                                'build_id': bundle['build_id'], 'git_commit': COMMIT, 'target': target()})
    return archive, receipt


def test_metadata_fixture_is_verified_without_executing_a_runtime(tmp_path):
    archive, receipt = package(tmp_path)
    root, bundle = verifier.extract_verified(archive, receipt, tmp_path / 'extract', COMMIT)
    assert bundle['git_commit'] == COMMIT
    assert (root / 'start.sh').read_text() == 'non-executable contract fixture'
    assert not (root / '.venv').exists()


@pytest.mark.parametrize('problem', ['digest', 'commit'])
def test_wrong_archive_identity_is_rejected_before_extraction(tmp_path, problem):
    archive, receipt = package(tmp_path)
    identity = verifier.json_file(receipt)
    identity['sha256' if problem == 'digest' else 'git_commit'] = '0' * (64 if problem == 'digest' else 40)
    receipt.write_text(json.dumps(identity))
    with pytest.raises(RuntimeError, match='receipt'):
        verifier.extract_verified(archive, receipt, tmp_path / 'extract', COMMIT)
    assert not (tmp_path / 'extract').exists()


def test_rehashed_partial_fixture_cannot_pass_as_a_real_release(tmp_path):
    archive, receipt = package(tmp_path, lambda root, bundle, native: bundle.update(validation_scope='PARTIAL TEST FIXTURE'))
    with pytest.raises(RuntimeError, match='Partial validation'):
        verifier.extract_verified(archive, receipt, tmp_path / 'extract', COMMIT)


@pytest.mark.skipif(sys.platform != 'linux', reason='Linux distribution provenance')
@pytest.mark.parametrize('problem', ['missing', 'package', 'bytes', 'license'])
def test_native_provenance_cannot_be_removed_or_replaced_by_rehashing(tmp_path, problem):
    def damage(root, bundle, native):
        if problem == 'missing':
            bundle['native_runtime'] = None
        elif problem == 'package':
            native['libraries'][0]['package'] = 'unregistered-copy'
        elif problem == 'bytes':
            native['libraries'][0]['package_md5'] = '0' * 32
        else:
            native['libraries'][0]['license_paths'] = []
        write(root, 'runtime/native-manifest.json', native)
    archive, receipt = package(tmp_path, damage)
    with pytest.raises(RuntimeError, match='[Nn]ative'):
        verifier.extract_verified(archive, receipt, tmp_path / 'extract', COMMIT)


@pytest.mark.parametrize('name', ['CableStudio/../escape.py', 'outside/launch.py', 'CableStudio/extra.py'])
def test_archive_paths_and_unsealed_files_are_rejected(tmp_path, name):
    archive, receipt = package(tmp_path, extra=(name, 'payload'))
    with pytest.raises(RuntimeError):
        verifier.extract_verified(archive, receipt, tmp_path / 'extract', COMMIT)
    assert not (tmp_path / 'escape.py').exists()


def test_archive_symlink_is_rejected_before_extraction(tmp_path):
    member = zipfile.ZipInfo('CableStudio/linked')
    member.external_attr = (stat.S_IFLNK | 0o777) << 16
    archive, receipt = package(tmp_path, extra=(member, '/outside'))
    with pytest.raises(RuntimeError, match='non-file'):
        verifier.extract_verified(archive, receipt, tmp_path / 'extract', COMMIT)
    assert not (tmp_path / 'extract').exists()


def test_failed_verification_leaves_an_explicit_failure_receipt(tmp_path):
    archive, receipt = package(tmp_path, lambda root, bundle, native: bundle.update(complete_release=False))
    output = tmp_path / 'evidence'
    assert verifier.verify(archive, receipt, output, COMMIT) == 1
    result = verifier.json_file(output / 'result.json')
    assert result['status'] == 'failed' and result['checks'] == []
    assert result['network_isolation'] == 'not_tested'
    assert 'Partial validation' in result['error']


def test_wrong_digest_gate_does_not_accept_an_unrelated_command_failure(tmp_path, monkeypatch):
    output = tmp_path / 'evidence'
    output.mkdir()
    gate = verifier.Gate(tmp_path / 'program', tmp_path / 'caller', output, {'checks': []})
    monkeypatch.setattr(verifier.subprocess, 'run', lambda *args, **kwargs:
                        subprocess.CompletedProcess([], 1, '', 'Cannot load the runtime'))
    with pytest.raises(RuntimeError, match='other than the wrong snapshot digest'):
        gate.run('refusal', ['workspace', 'verify'], refused=True)


@pytest.mark.skipif(os.name == 'nt', reason='POSIX fake-service lifecycle; Windows public launcher runs in the CI gate')
@pytest.mark.parametrize('early_exit', [False, True])
def test_fake_host_cleanup_and_unexpected_exit_detection(tmp_path, monkeypatch, early_exit):
    output = tmp_path / 'evidence'
    output.mkdir()
    gate = verifier.Gate(tmp_path / 'program', tmp_path / 'caller', output, {'checks': []})
    script = tmp_path / 'service.py'
    script.write_text('''import argparse,json,pathlib,signal,socket,sys
from http.server import BaseHTTPRequestHandler,HTTPServer
args=argparse.ArgumentParser();args.add_argument('--home');args.add_argument('--port',type=int);args.add_argument('--no-browser',action='store_true');args=args.parse_args()
home=pathlib.Path(args.home).resolve();lock=home.parent/'.workspace.studio-lock'
lock.write_text(json.dumps({'schema':'cablesim.studio.workspace-lock/1','host':socket.gethostname(),'pid':__import__('os').getpid()}))
class Handler(BaseHTTPRequestHandler):
 def do_GET(self):
  self.send_response(200);self.send_header('Content-Type','application/json');self.end_headers();self.wfile.write(json.dumps({'home':str(home),'agent':{'configured':False}}).encode())
 def log_message(self,*args):pass
def stop(*args):
 lock.unlink();(home.parent/'stopped').write_text('done');raise SystemExit(0)
signal.signal(signal.SIGTERM,stop)
HTTPServer(('127.0.0.1',args.port),Handler).serve_forever()
''')
    monkeypatch.setattr(gate, 'command', lambda arguments: [sys.executable, str(script), *arguments])
    if early_exit:
        with pytest.raises(RuntimeError, match='exited before the requested stop'):
            with gate.running('fake-host'):
                os.kill(gate.owner_pid(), signal.SIGTERM)
                deadline = time.monotonic() + 5
                while gate.lock.exists() and time.monotonic() < deadline:
                    time.sleep(.01)
                time.sleep(.1)
    else:
        with gate.running('fake-host'):
            assert gate.request('/api/status')['home'] == str(gate.home)
    assert (gate.caller / 'stopped').read_text() == 'done'
    assert not gate.lock.exists()
