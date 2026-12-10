#!/usr/bin/env python3
"""Inventory or archive a stopped CableSimPro SQLite workspace without modifying it."""
from __future__ import annotations

import argparse
from contextlib import closing
from base64 import b64encode
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import stat
import sys

SCHEMA = 'cablesim.studio.legacy-archive/1'
DATABASE = 'legacy.sqlite'
MANIFEST = 'manifest.json'

# Constants, never names from SQL metadata or from a caller.
TABLES = {
    'workspaces': '工程',
    'workspace_revisions': '工程修订',
    'workspace_history': '撤销与重做历史',
    'workspace_runs': '旧工作区计算记录',
    'workspace_audit': '审计',
    'workspace_proposals': '工程提案',
    'studies': '研究',
    'study_versions': '研究修订',
    'study_runs': '研究运行',
    'deliveries': '交付文件记录',
    'type_series': '产品系列',
    'type_series_specs': '产品规格',
    'type_series_versions': '型号版本',
    'type_table_uploads': '原始导入表',
    'type_measurement_reports': '测试报告原件',
    'batch_configurations': '批量配置',
    'dataset_runs': '批量计算记录',
}
EXTERNAL = [
    '数据库外的 FEM 与批量输出目录、外部求解器文件',
    '数据库外的验证复现资料、Agent 对话和配置',
    '控制中心、超算账户及云端作业数据',
]
HISTORY = {
    'workspaces': ('id', 'revision', 'created', 'updated'),
    'studies': ('id', 'workspace', 'revision'),
    'study_runs': ('id', 'workspace', 'study', 'sequence', 'status', 'input_digest', 'output_digest', 'created', 'finished'),
    'deliveries': ('id', 'workspace', 'renderer', 'digest', 'created'),
    'type_series': ('id', 'name', 'created'),
    'type_series_specs': ('id', 'series', 'spec_key'),
    'dataset_runs': ('id', 'workspace', 'status', 'updated'),
}


def regular(path: Path) -> Path:
    if path.is_symlink():
        raise ValueError(f'拒绝使用符号链接：{path}')
    path = path.resolve(strict=True)
    if not path.is_file():
        raise ValueError(f'不是普通文件：{path}')
    return path


def cold_identity(path: Path) -> tuple[int, int, int, int, int]:
    # An immutable SQLite open deliberately does not process a live WAL or roll
    # back a journal. Refuse those instead of silently producing a stale copy.
    for suffix in ('-wal', '-shm', '-journal'):
        if os.path.lexists(f'{path}{suffix}'):
            raise ValueError(f'发现 SQLite {suffix} 辅助文件。请正常退出旧版，让 SQLite 完成检查点后再试。不得手工删辅助文件。')
    info = path.stat(follow_symlinks=False)
    if not stat.S_ISREG(info.st_mode):
        raise ValueError('源文件不再是普通文件。')
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def inspect(path: Path) -> dict:
    path = regular(path)
    before = cold_identity(path)
    with closing(sqlite3.connect(path.as_uri() + '?mode=ro&immutable=1', uri=True)) as db:
        db.execute('PRAGMA trusted_schema=OFF')
        db.execute('PRAGMA query_only=ON')
        if db.execute('PRAGMA quick_check(1)').fetchone() != ('ok',):
            raise ValueError('SQLite 完整性检查失败。')
        columns = {row[1] for row in db.execute('PRAGMA table_info(workspaces)')}
        names = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if 'workspaces' not in names or not {'id', 'revision', 'state', 'created', 'updated'} <= columns:
            raise ValueError('不是可识别的旧版 CableSimPro 工程库；需要 workspaces 表及旧版结构。')
        counts = {name: {'label': label, 'rows': db.execute(f'SELECT COUNT(*) FROM "{name}"').fetchone()[0]}
                  for name, label in TABLES.items() if name in names}
        version = db.execute('PRAGMA user_version').fetchone()[0]
    if before != cold_identity(path):
        raise ValueError('读取期间源库变化；请停止旧版后重试。')
    return {'source_user_version': version, 'tables': counts,
            'other_user_tables': sorted(name for name in names if name not in TABLES and not name.startswith('sqlite_')),
            'native_studio_import': False, 'not_in_sqlite_archive': EXTERNAL}


def file_digest(path: Path, dst=None) -> tuple[str, int, tuple[int, int]]:
    sha = hashlib.sha256()
    size = 0
    fd = os.open(path, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_BINARY', 0))
    with os.fdopen(fd, 'rb') as src:
        info = os.fstat(src.fileno())
        if not stat.S_ISREG(info.st_mode):
            raise ValueError('拒绝读取非普通文件。')
        while chunk := src.read(1024 * 1024):
            sha.update(chunk)
            size += len(chunk)
            if dst is not None:
                dst.write(chunk)
    return sha.hexdigest(), size, (info.st_dev, info.st_ino)


def archive(source: Path, output: Path) -> dict:
    source = regular(source)
    before = cold_identity(source)
    # Require a new destination to avoid overwriting another backup/workspace.
    if os.path.lexists(output):
        raise ValueError('归档目标已存在；请选择新的文件夹。')
    parent = output.parent.resolve(strict=True)
    target = parent / output.name
    target.mkdir(mode=0o700, exist_ok=False)
    try:
        copy = target / DATABASE
        with os.fdopen(os.open(copy, os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, 'O_BINARY', 0), 0o600), 'wb') as dst:
            digest, size, identity = file_digest(source, dst)
            dst.flush()
            os.fsync(dst.fileno())
        if before != cold_identity(source) or identity != before[:2] or size != before[2]:
            raise ValueError('归档期间源库变化；请停止旧版后重试。')
        inventory = inspect(copy)
        check, length, _ = file_digest(copy)
        if check != digest or length != size:
            raise ValueError('写入的归档副本摘要不匹配。')
        manifest = {'schema': SCHEMA, 'database': DATABASE, 'bytes': size, 'sha256': digest, 'inventory': inventory}
        with os.fdopen(os.open(target / MANIFEST, os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, 'O_BINARY', 0), 0o600), 'w', encoding='utf-8') as dst:
            json.dump(manifest, dst, ensure_ascii=False, indent=2)
            dst.write('\n')
            dst.flush()
            os.fsync(dst.fileno())
        return manifest
    except Exception:
        # Never advertise an incomplete archive or remove unrelated files.
        for name in (MANIFEST, DATABASE):
            (target / name).unlink(missing_ok=True)
        target.rmdir()
        raise


def verify(directory: Path) -> dict:
    if directory.is_symlink():
        raise ValueError('拒绝使用符号链接归档目录。')
    manifest_file = regular(directory / MANIFEST)
    if manifest_file.stat().st_size > 8 * 1024 * 1024:
        raise ValueError('归档清单大小超出限制。')
    manifest = json.loads(manifest_file.read_text(encoding='utf-8'))
    if not isinstance(manifest, dict) or manifest.get('schema') != SCHEMA or manifest.get('database') != DATABASE:
        raise ValueError('无法识别旧库归档清单。')
    database = regular(directory / DATABASE)
    before = cold_identity(database)
    digest, size, identity = file_digest(database)
    if digest != manifest.get('sha256') or size != manifest.get('bytes') or identity != before[:2]:
        raise ValueError('归档数据库摘要或大小不匹配。')
    if inspect(database) != manifest.get('inventory') or before != cold_identity(database):
        raise ValueError('归档数据库内容与清单不匹配或已变化。')
    return manifest


def history(directory: Path, table: str, record_id: str | None, limit: int, offset: int) -> dict:
    database = regular(directory / DATABASE)
    before = cold_identity(database)
    manifest = verify(directory)
    if table not in HISTORY or table not in manifest['inventory']['tables']:
        raise ValueError('此归档没有可浏览的指定记录表。')
    with closing(sqlite3.connect(database.as_uri() + '?mode=ro&immutable=1', uri=True)) as db:
        db.execute('PRAGMA trusted_schema=OFF')
        db.execute('PRAGMA query_only=ON')
        # Large raw records stay in SQLite rather than producing an unbounded
        # stdout document. This limit does not affect archival or inventories.
        db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 8 * 1024 * 1024)
        db.row_factory = sqlite3.Row
        columns = {row['name'] for row in db.execute(f'PRAGMA table_info("{table}")')}
        if 'id' not in columns:
            raise ValueError('旧记录表没有受支持的标识列。')
        if record_id is None:
            summary_columns = ','.join(f'"{name}"' for name in HISTORY[table] if name in columns)
            found = db.execute(f'SELECT {summary_columns} FROM "{table}" ORDER BY id LIMIT ? OFFSET ?',
                               (limit, offset)).fetchall()
        else:
            found = db.execute(f'SELECT * FROM "{table}" WHERE id = ? LIMIT 2', (record_id,)).fetchall()
            if len(found) != 1:
                raise ValueError('未找到唯一的原始记录。')
    if before != cold_identity(database):
        raise ValueError('读取记录期间归档数据库变化。')
    # Preserve JSON columns as their original strings and never render stored
    # HTML. Raw BLOBs are encoded explicitly for reversible JSON transport.
    def wire(value):
        return {'encoding': 'base64', 'data': b64encode(value).decode('ascii')} if isinstance(value, bytes) else value
    return {'schema': 'cablesim.studio.legacy-history-view/1', 'database_sha256': manifest['sha256'],
            'table': table, 'native_studio_import': False,
            'offset': offset if record_id is None else None,
            'total': manifest['inventory']['tables'][table]['rows'],
            'records': [{key: wire(row[key]) for key in row.keys()} for row in found]}


def main(args=None) -> int:
    cli = argparse.ArgumentParser(description=__doc__)
    mutually_exclusive = cli.add_mutually_exclusive_group(required=True)
    mutually_exclusive.add_argument('--source', type=Path, help='已停止的旧版 SQLite 工程库')
    mutually_exclusive.add_argument('--verify', type=Path, help='核对已有的归档目录')
    cli.add_argument('--output', type=Path, help='可选：创建只读归档副本的全新目录；省略时只盘点')
    cli.add_argument('--history', choices=tuple(HISTORY), help='与 --verify 一起使用，分页浏览原始记录')
    cli.add_argument('--record', help='与 --history 一起使用，输出一个精确 ID 的完整原始记录')
    cli.add_argument('--limit', type=int, default=50)
    cli.add_argument('--offset', type=int, default=0)
    options = cli.parse_args(args)
    if options.verify and options.output:
        cli.error('--verify 不能与 --output 一起使用')
    if (options.history and not options.verify) or (options.record and not options.history):
        cli.error('--history 需要 --verify；--record 需要 --history')
    if not 1 <= options.limit <= 100 or not 0 <= options.offset <= 10**8:
        cli.error('记录分页需要 1–100 条，偏移量不能为负或超过 100000000')
    try:
        if options.history:
            result = history(options.verify, options.history, options.record, options.limit, options.offset)
        elif options.verify:
            result = verify(options.verify)
        elif options.output:
            result = archive(options.source, options.output)
        else:
            result = inspect(options.source)
        print(json.dumps(result, ensure_ascii=True, indent=2))
        return 0
    except (OSError, sqlite3.Error, ValueError) as error:
        print(f'旧版工程数据工具：{error}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
