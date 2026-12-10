"""Prepare an immutable-input IEC spatial thermal plan, without mesh, solver, or network.

The actual native plugin check builds a mesh and the sealed entry point requires Slurm.
The local geometry/contract preparation below is deliberately not a native preflight.
"""
from copy import deepcopy
import json
from math import isfinite
from pathlib import Path
import subprocess
import sys

PLUGIN = 'cablesim.simulation'
IEC = 'cablesim.iec60287'
CAPABILITY = 'iec-thermal-field'
ROOT = Path(__file__).resolve().parents[3]
_SCOPE = '仅均匀土壤直埋、保存的稳态负荷；二维等效层。未生成网格、未求解、未作 Slurm 原生预检。'


def prepare(record, options):
    # The long-lived core does not import plugin modules or modify its global import path.
    from . import CoreError
    try:
        child = subprocess.run([sys.executable, '-I', '-B', str(Path(__file__).resolve())],
                               input=json.dumps({'record': record, 'options': options}, ensure_ascii=False, allow_nan=False),
                               text=True, encoding='utf-8', capture_output=True, timeout=30, check=True)
        response = json.loads(child.stdout)
    except (subprocess.SubprocessError, OSError, ValueError) as error:
        raise CoreError('FEM_PLAN_PREPARATION_UNAVAILABLE', '无法完成本地方法准备；请检查插件安装。') from error
    if 'error' in response:
        issue = response['error']
        raise CoreError(issue['code'], issue['message'], issue.get('path'))
    return response['result']


def _prepare(record, options):
    from backend.kernel.catalogue_core import runner, CoreError
    from cablesim_sdk.validation import FieldValueError, pointer, validation_error
    from cablesim_sdk.parameter_units import translate
    from pydantic import ValidationError

    def fail(message, path=None):
        raise CoreError('FEM_PLAN_REFUSED', message, path)

    if (record.get('schema') != 'cablesim.studio.run/1' or record.get('status') != 'succeeded'
            or record.get('kind') != 'rating' or record.get('plugin_id') != IEC
            or record.get('capability') != 'steady-rating'):
        fail('只能从本机已经保存并成功的 IEC 60287 稳态校核建立 FEM 计划。', '/run')
    cases = record.get('request', {}).get('cases')
    document = record.get('document')
    source_case = cases[0] if isinstance(cases, list) and len(cases) == 1 and isinstance(cases[0], dict) else {}
    if (source_case.get('case_id') != 'main' or not isinstance(document, dict)
            or not isinstance(record.get('parameters'), dict)
            or runner.digest(source_case.get('input')) != runner.digest(document)
            or runner.digest(source_case.get('parameters')) != runner.digest(record['parameters'])):
        fail('保存的校核请求与运行快照不一致。', '/run/request')
    source_digest = record.get('request_sha256', '')
    if not isinstance(source_digest, str) or len(source_digest) != 64 or any(c not in 'abcdef0123456789' for c in source_digest):
        fail('源运行缺少有效请求摘要。', '/run/request_sha256')

    sections = document.get('sections', [])
    loads = document.get('load_cases', [])
    if (len(sections) != 1 or len(loads) != 1 or sections[0].get('kind') != 'ground'
            or sections[0].get('soil_layers') or sections[0].get('backfill') or sections[0].get('enclosures')
            or loads[0].get('kind') != 'steady' or loads[0].get('profile')):
        fail('当前计划只支持一个均匀土壤直埋截面及一个稳态负荷，不支持分层、回填、排管或暂态。', '/input/sections')

    if options.get('equivalent_layers_acknowledged') is not True:
        fail('需明确确认二维同心等效层的适用性。', '/options/equivalent_layers_acknowledged')
    source = options.get('source')
    if not isinstance(source, str) or not source.strip() or len(source) > 1000:
        fail('请填写域、网格及等效层选择依据。', '/options/source')
    sizes = options.get('mesh_sizes_m')
    if (not isinstance(sizes, list) or not 1 <= len(sizes) <= 5 or any(
            isinstance(v, bool) or not isinstance(v, (float, int)) or not isfinite(v) or v <= 0 for v in sizes)
            or len(set(sizes)) != len(sizes)):
        fail('输入 1–5 个互不重复的正数近场尺寸。', '/options/mesh_sizes_m')
    materials = options.get('material_thermal_resistivity', {})
    if not isinstance(materials, dict) or len(materials) > 64 or any(not isinstance(v, dict)
        or not isinstance(v.get('source'), str) or not v['source'].strip() or len(v['source']) > 1000
        for v in materials.values()):
        fail('缺失材料参数需要逐项填写有依据的热阻率和来源。', '/options/material_thermal_resistivity')
    iec = deepcopy(record['parameters'])
    if any(key in iec for key in ('external_loss_reference', 'external_loss_artifact', 'native_artifact_reference', 'native_artifact', '_artifact_reuse_sha256')):
        fail('依赖旧损耗/原生工件的工程不支持本计划。', '/run/parameters')
    iec['operation'] = 'temperature'
    source_seal = runner.verify(IEC)
    if (runner.manifest(IEC)[1] != record.get('manifest_sha256')
            or source_seal['version'] != record.get('plugin_version')
            or runner.capability(IEC, 'steady-rating')['method_version'] != record.get('method_version')):
        fail('当前插件与保存的源校核版本/封签不同；请勿混用历史方法。', '/run/manifest_sha256')
    target_seal = runner.verify(PLUGIN)
    spec = runner.capability(PLUGIN, CAPABILITY)

    # Only the sealed, locally installed preparation routine is used. Import roots
    # are fixed by the application and isolated to this short-lived process.
    sys.path[:0] = [str(runner.plugin_root(p) / 'src') for p in (PLUGIN, IEC)]
    from cablesim_simulation.three_core_thermal import prepare as target_prepare

    planned = []
    for i, size in enumerate(sizes, start=1):
        parameters = {
            'domain_options': {
                'section_id': sections[0]['id'], 'load_id': loads[0]['id'], 'bounds_m': options['bounds_m'],
                'equivalent_layers_acknowledged': True,
                'source': source.strip(),
            },
            'outer_boundary': 'kennelly_image', 'iec': iec, 'material_thermal_resistivity': materials,
            'mesh': {
                'size_m': size, 'far_size_m': options['far_size_m'], 'transition_m': options['transition_m'],
                'max_nodes': options['max_nodes'], 'field_order': 1,
            },
        }
        case = {'case_id': f'fem-mesh-{i:02d}', 'input': document, 'parameters': parameters}
        try:
            normalized = runner.normalize_parameters(spec, case)
            target_prepare(document, translate(spec['parameter_schema'], normalized, to_runtime=True), allow_single_core=True)
        except ValidationError as error:
            first = validation_error(error)
            fail(first['message'], first['path'])
        except FieldValueError as error:
            fail(str(error), pointer(error.field_path))
        except ValueError as error:
            fail(str(error), '/options')
        planned.append({**case, 'parameters': normalized})

    if len(json.dumps(planned, ensure_ascii=False).encode('utf-8')) > 1_900_000:
        fail('计划过大；请减少网格工况后重试。', '/cases')
    return {
        'schema': 'cablesim.studio.hpc-plan/1',
        'method': {'plugin_id': PLUGIN, 'capability': CAPABILITY, 'version': target_seal['version'],
                   'method_version': spec['method_version'], 'manifest_sha256': runner.manifest(PLUGIN)[1]},
        'cases': planned,
        'studio_plan': {'project': record['project']['id'], 'run': record['id'], 'request_sha256': source_digest,
                        'domain_sha256': runner.digest(document), 'scope': _SCOPE,
                        'geometry_preparation': 'passed', 'native_preflight': 'not_run',
                        'solve': 'not_run', 'submission': 'not_sent'},
    }


if __name__ == '__main__':
    sys.path.insert(0, str(ROOT))
    from backend.kernel.catalogue_core import CoreError
    try:
        value = json.load(sys.stdin)
        output = {'result': _prepare(value['record'], value['options'])}
    except CoreError as error:
        output = {'error': error.as_dict()}
    except (KeyError, TypeError, ValueError):
        output = {'error': {'code': 'FEM_PLAN_INVALID', 'message': '保存的校核或计划选项格式不完整。'}}
    print(json.dumps(output, ensure_ascii=False, allow_nan=False))
