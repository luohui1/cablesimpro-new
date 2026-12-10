"""CAD orchestration only. The sealed CadQuery plugin owns all geometry."""
from hashlib import sha256
from threading import Lock

from . import CoreError, runner

_building = Lock()


def build(entry, reference_detail=False, length_m=.18, visualization_only=False):
    payload = entry['payload']
    cable = payload['cable_type']
    document = {'schema_version': 'cablesim.domain/1', 'materials': payload['materials'],
                'cable_types': [cable], 'circuits': [], 'sections': []}
    result = _build(document, 'product', length_m, visualization_only)
    if reference_detail:
        from .cad_detail import refine_prismatic_layers
        try:
            result['presentation_meshes'] = refine_prismatic_layers(result['model'])
        except CoreError as error:
            result['warnings'] = [*result['warnings'], {'code': error.code, 'message': error.message}]
        except (RuntimeError, ValueError, KeyError, IndexError, TypeError, AttributeError):
            result['warnings'] = [*result['warnings'], {
                'code': 'CAD_DETAIL_UNAVAILABLE', 'message': '无法生成精细显示网格，已保留插件原显示网格和 STEP。',
            }]
    return result


def build_design_example():
    # Lazy by design: Studio and its product geometry do not require the old scenario adapter to start.
    from backend.kernel.cable_example import example

    from .cad_detail import refine_copper_screen

    document = example()['document']
    geometry = _build(document, 'design_example')
    model = geometry['model']
    layer_counts = [layer.get('solid_count') for layer in model['layers']]
    if not layer_counts or any(type(count) is not int or count < 1 for count in layer_counts):
        raise CoreError('CAD_ARTIFACT_INVALID', '设计样例未交付有效的实体计数，不显示替代模型。')
    counts = {name: sum(layer['solid_count'] for layer in model['layers'] if layer['role'] == role)
              for name, role in [('conductor_strands', 'conductor'), ('screen_wires', 'metallic_screen'), ('armour_wires', 'armour')]}
    if not all(counts.values()):
        raise CoreError('CAD_ARTIFACT_INVALID', '设计样例缺少导体、铜丝屏蔽或铠装实体，不显示替代模型。')
    try:
        presentation = refine_copper_screen(model)
    except CoreError as error:
        presentation = {}
        geometry = {**geometry, 'warnings': [*geometry['warnings'], {'code': error.code, 'message': error.message}]}
    return {**geometry, 'presentation_meshes': presentation, 'provenance': document['provenance'], 'solid_count': sum(layer_counts), 'counts': counts,
            'content_sha256': runner.digest(document), 'step_sha256': sha256(model['step_text'].encode('utf-8')).hexdigest()}


def _build(document, case_id, length_m=.18, visualization_only=False):
    case = {'case_id': case_id, 'input': document,
            'parameters': {'cable_type_id': document['cable_types'][0]['id'], 'length_m': length_m, 'include_exact': True,
                           'visualization_only': visualization_only}}
    # Native CAD work is serialized; nothing substitutes for a refused model.
    with _building:
        result = runner.run('cablesim.cable-geometry', 'concentric-model', [case])
    outcome = result['cases'][0]
    if outcome['status'] != 'succeeded':
        error = outcome['error']
        raise CoreError(error['code'], error['message'], error.get('path'))
    model = outcome['artifacts']['x-cablesim.cad-model']
    if model.get('schema') != 'cablesim.cad-model/1' or model.get('step_unit') != 'mm' or not model.get('step_text'):
        raise CoreError('CAD_ARTIFACT_INVALID', '几何插件未交付有效的毫米制 STEP，未显示替代模型。')
    return {'model': model, 'method': {key: result[key] for key in (
        'plugin_id', 'plugin_version', 'capability', 'method_version', 'manifest_sha256', 'request_sha256')},
        'environment': result['environment'], 'artifact_sha256': outcome['artifact_digests']['x-cablesim.cad-model'],
        'warnings': outcome['warnings']}
