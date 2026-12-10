#!/usr/bin/env python3
"""Safely continue a narrow, physically identical legacy input as a new Studio project."""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import sqlite3
import sys
from uuid import uuid4

from legacy_migration import DATABASE, cold_identity, history, regular

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from backend.kernel.catalogue_core import CoreError, library, methods, runner, study
from backend.plugin_host.manifest import Manifest
from cablesim_sdk.domain import DomainDocument

SCHEMA = 'cablesim.studio.legacy-project-plan/1'
DOMAIN = 'cablesim.domain/1'
METHOD = 'iec60287.steady'


def digest(data):
    return sha256(json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()).hexdigest()


def physical(domain):
    result = dict(DomainDocument.model_validate(domain).model_dump(mode='json', exclude_none=True))
    result.pop('name', None)
    result.pop('provenance', None)
    for item in (*result['materials'], *result['cable_types'], *result['sections'], *result['circuits']):
        item.pop('label', None)
    for section in result['sections']:
        template = section.get('layout_template')
        if template:
            template.pop('id', None)
            template.pop('version', None)
    return result


def differences(old, new, path='', remaining=8):
    if old == new or remaining <= 0:
        return []
    if isinstance(old, dict) and isinstance(new, dict):
        result = []
        for key in sorted(old.keys() | new.keys()):
            here = f'{path}/{key}'
            if key not in old or key not in new:
                result.append(here)
            else:
                result += differences(old[key], new[key], here, remaining - len(result))
            if len(result) >= remaining:
                break
        return result
    if isinstance(old, list) and isinstance(new, list) and len(old) == len(new):
        result = []
        for i, (left, right) in enumerate(zip(old, new)):
            result += differences(left, right, f'{path}/{i}', remaining - len(result))
            if len(result) >= remaining:
                break
        return result
    return [path or '/']


def _id(value):
    return isinstance(value, str) and bool(value) and len(value) <= 128


def _strings(*values):
    if not all(_id(value) for value in values):
        raise ValueError('旧研究或运行标识缺失。')


def plan_from_history(source, *, model_id=None, models=None):
    """Compare a verified history view; never writes a workspace or solves ampacity."""
    row, = source['records']
    run_id, workspace, study_id = row.get('id'), row.get('workspace'), row.get('study')
    _strings(run_id, workspace, study_id)
    snap_raw = row.get('snapshot')
    if not isinstance(snap_raw, str):
        raise ValueError('没有可核验的旧输入快照。')
    snap = json.loads(snap_raw)
    if not isinstance(snap, dict) or digest(snap) != row.get('input_digest'):
        raise ValueError('原始运行输入摘要不匹配。')
    if snap.get('workspace_id') != workspace or snap.get('study_id') != study_id:
        raise ValueError('旧运行归属与快照不一致。')
    origin = {'archive_sha256': source['database_sha256'], 'workspace_id': workspace, 'study_id': study_id,
              'run_id': run_id, 'study_revision': snap.get('study_revision'), 'workspace_revision': snap.get('workspace_revision'),
              'old_input_sha256': row['input_digest'], 'old_output_sha256': row.get('output_digest')}
    blocked: list[dict] = []
    def issue(code, detail, paths=None):
        blocked.append({'code': code, 'message': detail, **({'paths': paths} if paths else {})})

    result = {'schema': SCHEMA, 'mode': 'dry-run', 'legacy': origin, 'issues': blocked,
              'status': 'blocked', 'copied_legacy_runs': 0, 'writes': False}
    definition = snap.get('definition')
    if not isinstance(definition, dict):
        issue('STUDY_UNSUPPORTED', '旧运行缺少研究定义。')
        return result, None
    identity = definition.get('method')
    if not isinstance(identity, dict):
        issue('METHOD_UNSUPPORTED', '旧运行缺少可核对的方法标识。')
        return result, None
    origin['old_method'] = identity
    cases = snap.get('cases')
    driver = definition.get('driver')
    if (row.get('status') != 'succeeded' or definition.get('task') != 'rating'
            or definition.get('input_source') != 'domain' or not isinstance(driver, dict) or driver.get('kind') != 'single'
            or definition.get('crosschecks') or not isinstance(cases, list) or len(cases) != 1 or not isinstance(cases[0], dict)):
        issue('STUDY_UNSUPPORTED', '只迁移一个已保存成功的地下稳态单工况；旧失败、批次、优化、对照及其他方法保持归档。')
        return result, None
    if (identity.get('plugin_id'), identity.get('capability')) != (methods.IEC, methods.STEADY):
        issue('METHOD_UNSUPPORTED', '没有相同的 Studio 稳态载流量方法入口。')
        return result, None
    raw_manifest, manifest_sha256 = runner.manifest(methods.IEC)
    installed_release = digest(Manifest.model_validate(raw_manifest).model_dump(mode='json', by_alias=True))
    old_manifests = snap.get('method_manifests')
    old_manifest = old_manifests.get(installed_release) if isinstance(old_manifests, dict) else None
    if (identity.get('version') != raw_manifest['version'] or identity.get('release_digest') != installed_release
            or not old_manifest or digest(old_manifest) != installed_release):
        issue('METHOD_SEAL_CHANGED', '旧运行的插件版号、发行摘要或快照封签不匹配；不替换为相近方法。')
    else:
        try:
            runner.verify(methods.IEC)
        except CoreError as err:
            issue('METHOD_SEAL_CHANGED', str(err))

    case, = cases
    domain = case.get('input')
    override = case.get('parameters')
    if not isinstance(domain, dict) or domain.get('schema_version') != DOMAIN or not isinstance(override, dict):
        issue('DOMAIN_UNSUPPORTED', '缺少旧领域输入或方法参数。')
        return result, None
    try:
        old = physical(domain)
    except (ValueError, TypeError):
        issue('DOMAIN_INVALID', '旧工况无法通过当前领域数据校验。')
        return result, None
    physical_origin = old.copy()
    cable_types, sections, circuits, loads = (old[key] for key in ('cable_types', 'sections', 'circuits', 'load_cases'))
    if any(len(items) != 1 for items in (cable_types, sections, circuits, loads)):
        issue('LAYOUT_UNSUPPORTED', '当前仅允许一个电缆型号、一段敷设、一回路及一个稳态负荷。')
        return result, None
    cable_type, section, circuit, load = cable_types[0], sections[0], circuits[0], loads[0]
    template = section.get('layout_template') or {}
    if (cable_type.get('construction') != 'single_core' or section.get('kind') != 'ground'
            or template.get('kind') not in ('trefoil', 'flat') or section.get('enclosures') or section.get('backfill')
            or section.get('soil_layers') or load.get('kind') != 'steady'
            or circuit.get('system', {}).get('kind') != 'ac_three_phase'):
        issue('LAYOUT_UNSUPPORTED', '只迁移三相单芯、单回直埋品字形或水平、均匀土、稳态负荷；不猜测其它布置。')
        return result, None
    if section.get('length') != 1.0:
        issue('SECTION_LENGTH_UNMAPPED', 'Studio 该输入固定为 1 m 基准段；原段长不同，不能按同工况承接。', ['/sections/0/length'])
    if old.get('criteria'):
        issue('CRITERIA_UNMAPPED', '旧运行另设判据；Studio 此入口不能无损表示该显式条件。', ['/criteria'])
    pool = list(models if models is not None else library.entries())
    old_cable_materials = {m['id']: m for m in old['materials']}
    candidates = []
    for candidate in pool:
        if model_id is not None and candidate['id'] != model_id:
            continue
        payload = candidate['payload']
        mat_copy = {m['id']: {k: v for k, v in m.items() if k != 'label'} for m in payload['materials']}
        ct_copy = {k: v for k, v in payload['cable_type'].items() if k != 'label'}
        if ct_copy == cable_type and all(old_cable_materials.get(key) == value for key, value in mat_copy.items()):
            candidates.append(candidate)
    if len(candidates) != 1:
        issue('MODEL_IDENTITY_NOT_UNIQUE', '当前随包型号库没有唯一的等结构、等材料版本；禁止按名称或截面积替代。')
        return result, None
    model, = candidates
    if section.get('medium', {}).get('material') not in old_cable_materials or circuit['id'] not in load.get('currents', {}):
        issue('CONDITIONS_UNMAPPED', '缺少可追溯的原土材料或回路电流。')
        return result, None
    soil = old_cable_materials[section['medium']['material']]
    system = circuit['system']
    installation = dict(layout=template.get('kind'), depth_m=template.get('depth'), spacing_m=template.get('spacing'),
                        duct=None, backfill=None, bonding=(circuit.get('bonding') or {}).get('kind'))
    temperature = section['medium'].get('surface_temperature')
    conditions = dict(soil_thermal_resistivity=soil.get('thermal_resistivity'), ambient_temperature_c=temperature - 273.15 if isinstance(temperature, (int, float)) else None,
                      frequency_hz=system.get('frequency'), system_voltage_v=system.get('voltage'), currents_a=[load['currents'][circuit['id']]])
    name = definition.get('title')
    if not isinstance(name, str) or not name.strip() or len(name) > 80:
        issue('PROJECT_NAME_UNMAPPED', '缺少可直接表示的旧研究名称（最长 80 字）。')
        return result, None
    try:
        preview = study.preview({'name': name, 'cable': model, 'installation': installation,
                                 'conditions': conditions, 'parameters': override})
        rebuilt = physical(preview['document'])
        domain_differences = differences(physical_origin, rebuilt)
        if domain_differences:
            issue('PHYSICAL_INPUT_MISMATCH', '重组成新版输入后仍有差异；没有自动忽略数值或结构差异。', domain_differences)
        param_differences = differences(override, preview['parameters'])
        if param_differences:
            issue('METHOD_INPUT_MISMATCH', '重组后产生或更改了方法参数；不静默采用默认值。', param_differences)
    except (CoreError, ValueError, TypeError):
        issue('NEW_PREVIEW_REFUSED', 'Studio 无法按原输入组成工程。')
        return result, None
    result['mapped_preview'] = {'model_id': model['id'], 'model_version': model['version'], 'model_sha256': model['content_sha256'],
                                'installation': installation, 'conditions': conditions, 'method': METHOD,
                                'installed_manifest_sha256': manifest_sha256,
                                'physical_input_sha256': digest(rebuilt), 'old_physical_input_sha256': digest(old)}
    if blocked:
        return result, None
    result['status'] = 'ready'
    return result, {'name': name, 'model': model, 'installation': installation, 'conditions': conditions,
                    'parameters': override, 'original_input': domain}


def _json(path, value):
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w', encoding='utf-8') as fd:
        json.dump(value, fd, ensure_ascii=False, allow_nan=False, indent=2)
        fd.write('\n')


def write_project(archive, output, result, mapped):
    target = output.resolve()
    source = archive.resolve()
    if source == target or source in target.parents or target in source.parents or os.path.lexists(output):
        raise ValueError('迁移目标必须是归档目录之外、从未存在的独立工作区。')
    target.mkdir(mode=0o700)
    try:
        id_ = 'p-' + uuid4().hex
        project = target / 'projects' / id_
        project.mkdir(mode=0o700, parents=True)
        (project / 'runs').mkdir(mode=0o700)
        (project / 'reports').mkdir(mode=0o700)
        for part, value in [('cable', mapped['model']), ('installation', mapped['installation']), ('conditions', mapped['conditions']),
                            ('method', {'method': METHOD, 'parameters': mapped['parameters']})]:
            _json(project / f'{part}.json', {'schema': f'cablesim.studio.{part}/1', **value})
        # Preserve legacy reference data separately; never list old results as native current results.
        now = datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
        _json(project / 'legacy-provenance.json', {
            'schema': 'cablesim.studio.legacy-project-origin/1', 'new_project_id': id_, 'created': now,
            'legacy': result['legacy'], 'verified_mapping': result['mapped_preview'],
            'copied_legacy_runs': 0, 'original_domain_input': mapped['original_input'],
        })
        _json(project / 'project.json', {'schema': 'cablesim.studio.project/1', 'id': id_, 'name': mapped['name'],
                                        'created': now, 'updated': now, 'revision': 1})
        return id_
    except Exception:
        shutil.rmtree(target)
        raise


def main(args=None):
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--archive', type=Path, required=True, help='用 legacy_migration.py 生成的已校验归档')
    cli.add_argument('--run-id', required=True, help='精确的旧运行标识')
    cli.add_argument('--model-id', help='可选：只在指定当前随包型号中匹配，不绕开内容比较')
    cli.add_argument('--apply', action='store_true', help='明确确认创建一个全新工作区；不写入旧库')
    cli.add_argument('--output', type=Path, help='--apply 时必填：此前不存在的新版工作区目录')
    opts = cli.parse_args(args)
    if opts.apply != (opts.output is not None) or not _id(opts.run_id):
        cli.error('--apply 与 --output 一起使用；须给定有效旧运行标识')
    try:
        view = history(opts.archive, 'study_runs', opts.run_id, 1, 0)
        result, mapped = plan_from_history(view, model_id=opts.model_id)
        if opts.apply and mapped is not None:
            before = cold_identity(regular(opts.archive / DATABASE))
            recheck = history(opts.archive, 'study_runs', opts.run_id, 1, 0)
            if recheck != view or before != cold_identity(regular(opts.archive / DATABASE)):
                raise ValueError('准备过程中旧归档发生变化，未写入。')
            project = write_project(opts.archive, opts.output, result, mapped)
            result = {**result, 'mode': 'apply', 'status': 'created', 'writes': True,
                      'new_project_id': project, 'new_workspace': str(opts.output.resolve())}
        print(json.dumps(result, ensure_ascii=True, indent=2))
        return 0 if result['status'] != 'blocked' else 2
    except (OSError, ValueError, sqlite3.Error, CoreError, TypeError, KeyError) as err:
        print(f'旧工程继续编辑：{err}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
