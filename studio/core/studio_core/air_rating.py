"""Studio bridge for the IEC 60287 free-air method.

This module composes the selected, versioned cable-library entry into the same
cablesim.domain/1 document used by the buried rating workflow, then delegates
all physics to the sealed IEC plugin.
"""
from copy import deepcopy

from . import CoreError
from . import methods, runner, scene


def run(cable, ambient_temperature_c, current_a, frequency_hz, bonding, ks, kp, eddy,
        air_support, direct_solar, source, solar_surface_material=None,
        solar_absorption_coefficient=None, solar_absorption_source=None,
        solar_irradiance_w_m2=1030.0):
    if not isinstance(cable, dict) or cable.get('payload', {}).get('cable_type', {}).get('construction') != 'single_core':
        raise CoreError('AIR_CABLE_UNSUPPORTED', '空气敷设首发方法只接受型号库中的单芯电缆。', '/model_id')
    if bonding not in ('both_ends', 'single_point'):
        raise CoreError('AIR_BONDING_REQUIRED', '请明确选择护套接地方式。', '/bonding')
    if not isinstance(source, str) or not source.strip():
        raise CoreError('AIR_SOURCE_REQUIRED', '请填写电气参数与敷设工况来源。', '/source')
    params = deepcopy(cable.get('method_defaults') or {})
    params.update(deepcopy(cable.get('method_parameters') or {}))
    params.update({
        'ks': ks, 'kp': kp, 'eddy': eddy, 'air_support': air_support,
        'direct_solar': direct_solar, 'solar_surface_material': solar_surface_material,
        'solar_absorption_coefficient': solar_absorption_coefficient,
        'solar_absorption_source': solar_absorption_source,
        'solar_irradiance_w_m2': solar_irradiance_w_m2,
        'source': source.strip(), 'operation': 'rating', 'rating_mode': 'individual',
        'target_current_a': current_a,
    })
    solver = deepcopy(params.get('solver') or {})
    solver.setdefault('initial_sheath_temperature_k', ambient_temperature_c + 278.15)
    params['solver'] = solver
    installation = {
        'layout': 'trefoil', 'depth_m': 0.5, 'spacing_m': None, 'duct': None,
        'backfill': None, 'bonding': bonding,
    }
    conditions = {
        'soil_thermal_resistivity': 1.0, 'ambient_temperature_c': ambient_temperature_c,
        'frequency_hz': frequency_hz, 'system_voltage_v': cable['payload']['cable_type']['rating'].get('u'),
        'currents_a': [current_a],
    }
    composed = scene.compose('空气自由敷设载流量', cable, installation, conditions)
    document = composed['document']
    section = document['sections'][0]
    section['kind'] = 'air'
    section['medium']['material'] = 'material/air'
    section['placements'] = [{**point, 'z': 0.0} for point in section['placements']]
    document['materials'] = [item for item in document['materials'] if item['id'] != 'material/soil']
    document['materials'].append({'id': 'material/air', 'label': '环境空气', 'category': 'air'})
    document['provenance'].pop('/materials/material~1soil/thermal_resistivity', None)
    document['provenance']['/sections/section~1s1/medium/surface_temperature'] = {
        'kind': 'user', 'reference': '空气敷设工况：环境空气温度', 'reviewed': False}
    document['provenance']['/sections/section~1s1/placements'] = {
        'kind': 'user', 'reference': 'IEC 60287-2-1:2023 Table 3：三根单芯电缆接触品字形自由空气布置', 'reviewed': False}
    cases = [{'case_id': 'air', 'input': document, 'parameters': params}]
    run_record = runner.run(methods.IEC, 'air-rating', cases)
    case = run_record['cases'][0]
    return {
        'run': run_record, 'case': case, 'document': document, 'parameters': params,
        'model': {'id': cable['id'], 'name': cable['name'], 'version': cable['version'],
                  'content_sha256': cable['content_sha256'], 'source': cable.get('source')},
        'installation': installation, 'conditions': conditions,
    }
