from pathlib import Path
import json
import sqlite3
import subprocess
import sys

SCRIPT = Path(__file__).resolve().parents[2] / 'scripts' / 'legacy_migration.py'


def cli(*args):
    return subprocess.run([sys.executable, str(SCRIPT), *map(str, args)], capture_output=True, text=True, encoding='utf-8')


def make_db(path):
    db = sqlite3.connect(path)
    try:
        db.executescript("""
          PRAGMA user_version=11;
          CREATE TABLE workspaces (id TEXT PRIMARY KEY, revision INTEGER, cursor INTEGER, state TEXT, created TEXT, updated TEXT);
          CREATE TABLE study_runs (id TEXT PRIMARY KEY, workspace TEXT, status TEXT, snapshot TEXT, output_digest TEXT);
          CREATE TABLE deliveries (id TEXT PRIMARY KEY, workspace TEXT, html BLOB);
          INSERT INTO workspaces VALUES ('ws-legacy-123',7,1,'{}','2026-01-02','2026-01-03');
          INSERT INTO study_runs VALUES ('published-run-123','ws-legacy-123','succeeded','{}','pinned-digest');
          INSERT INTO deliveries VALUES ('delivery-123','ws-legacy-123',x'1122');
          CREATE TABLE unknown_extension (id INTEGER);
        """)
        db.commit()
    finally:
        db.close()


def test_inventory_and_archive_preserve_source_bytes_and_ids(tmp_path):
    src = tmp_path / '客户工程.sqlite'
    make_db(src)
    before = src.read_bytes()
    audit = cli('--source', src)
    assert audit.returncode == 0, audit.stderr
    result = json.loads(audit.stdout)
    assert result['source_user_version'] == 11
    assert result['tables']['workspaces']['rows'] == 1
    assert result['tables']['study_runs']['rows'] == 1
    assert result['other_user_tables'] == ['unknown_extension']
    assert result['native_studio_import'] is False
    assert list(tmp_path.iterdir()) == [src]
    target = tmp_path / 'archive'
    create = cli('--source', src, '--output', target)
    assert create.returncode == 0, create.stderr
    assert src.read_bytes() == before == (target / 'legacy.sqlite').read_bytes()
    assert cli('--verify', target).returncode == 0
    index = cli('--verify', target, '--history', 'study_runs', '--limit', 1)
    assert index.returncode == 0, index.stderr
    assert json.loads(index.stdout)['records'] == [{
        'id': 'published-run-123', 'workspace': 'ws-legacy-123', 'status': 'succeeded', 'output_digest': 'pinned-digest',
    }]
    detail = cli('--verify', target, '--history', 'deliveries', '--record', 'delivery-123')
    assert detail.returncode == 0, detail.stderr
    assert json.loads(detail.stdout)['records'][0]['html'] == {'encoding': 'base64', 'data': 'ESI='}
    assert cli('--verify', target, '--history', 'study_runs', '--record', 'no-such-run').returncode != 0
    assert cli('--source', src, '--output', target).returncode != 0
    copy = sqlite3.connect(target / 'legacy.sqlite')
    try:
        assert copy.execute('SELECT id, output_digest FROM study_runs').fetchone() == ('published-run-123', 'pinned-digest')
    finally:
        copy.close()
    with (target / 'legacy.sqlite').open('ab') as handle:
        handle.write(b'changed')
    assert cli('--verify', target).returncode != 0
    assert cli('--verify', target, '--history', 'study_runs').returncode != 0
    assert src.read_bytes() == before


def test_cold_wal_and_nonlegacy_inputs_are_refused(tmp_path):
    src = tmp_path / 'legacy.sqlite'
    make_db(src)
    with sqlite3.connect(src) as db:
        db.execute('PRAGMA journal_mode=WAL')
        db.execute('INSERT INTO unknown_extension VALUES (1)')
        db.commit()
        assert (tmp_path / 'legacy.sqlite-wal').exists()
        target = tmp_path / 'archive'
        assert cli('--source', src).returncode != 0
        assert cli('--source', src, '--output', target).returncode != 0
        assert not target.exists()
    db.close()
    other = tmp_path / 'unrelated.sqlite'
    with sqlite3.connect(other) as unrelated:
        unrelated.execute('CREATE TABLE rows (id TEXT)')
    unrelated.close()
    assert cli('--source', other).returncode != 0


def test_symbolic_link_is_refused(tmp_path):
    src = tmp_path / 'legacy.sqlite'
    make_db(src)
    alias = src.with_name('alias')
    alias.symlink_to(src)
    assert cli('--source', alias).returncode != 0
