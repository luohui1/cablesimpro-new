"""Studio bridge for the IEC 60287 free-air method.

This module composes the selected, versioned cable-library entry into the same
cablesim.domain/1 document used by the buried rating workflow, then delegates
all physics to the sealed IEC plugin.
"""
from math import sqrt

from . import CoreError
from . import methods, runner, scene


def run(cable, ambient_temperature_c, current_a, frequency_hz, bonding, ks, kp, eddy,
        air_support, wall_clearance_m, direct_solar, source, solar_surface_material=None,
        solar_absorption_coefficient=None, solar_absorption_source=None,
        solar_irradiance_w_m2=1000.0):
    if not isinstance(cable, dict) or cable.get('payload', {}).get('cable_type', {}).get('construction') != 'single_core':
        raise CoreError('AIR_CABLE_UNSUPPORTED', '空气敷设首发方法只接受型号库中的单芯电缆。', '/model_id')
    if bonding not in ('both_ends', 'single_point'):
        raise CoreError('AIR_BONDING_REQUIRED', '请明确选择护套接地方式。', '/bonding')
    if not isinstance(source, str) or not source.strip():
        raise CoreError('AIR_SOURCE_REQUIRED', '请填写电气参数与敷设工况来源。', '/source')
    params = {
        'ks': ks, 'kp': kp, 'eddy': eddy, 'air_support': air_support, 'wall_clearance_m': wall_clearance_m,
        'direct_solar': direct_solar, 'solar_surface_material': solar_surface_material,
        'solar_absorption_coefficient': solar_absorption_coefficient,
        'solar_absorption_source': solar_absorption_source,
        'solar_irradiance_w_m2': solar_irradiance_w_m2,
        'source': source.strip(), 'target_current_a': current_a,
    }
    params = {key: value for key, value in params.items() if value is not None}
    solver = {'initial_sheath_temperature_c': ambient_temperature_c + 5.0}
    params['solver'] = solver
    installation = {
        'layout': 'trefoil', 'depth_m': 0.5, 'spacing_m': None, 'duct': None,
        'backfill': None, 'bonding': bonding,
    }
    cable_rating = cable['payload']['cable_type']['rating']
    phase_voltage_v = next((cable_rating[key] for key in ('u0_v', 'u0', 'phase_voltage_v') if cable_rating.get(key) is not None), None)
    system_voltage_v = next((cable_rating[key] for key in ('u_v', 'u', 'system_voltage_v') if cable_rating.get(key) is not None), None)
    if phase_voltage_v is None:
        raise CoreError('AIR_RATING_MISSING_VOLTAGE', '型号库缺少相电压 U0，无法执行空气载流量计算。', '/model_id')
    if system_voltage_v is None:
        system_voltage_v = phase_voltage_v * sqrt(3.0)
    conditions = {
        'soil_thermal_resistivity': 1.0, 'ambient_temperature_c': ambient_temperature_c,
        'frequency_hz': frequency_hz, 'system_voltage_v': system_voltage_v,
        'currents_a': [current_a],
    }
    composed = scene.compose('空气自由敷设载流量', cable, installation, conditions)
    document = composed['document']
    section = document['sections'][0]
    section['kind'] = 'air'
    section['medium']['material'] = 'material/air'
    section['medium'].pop('surface_temperature', None)
    section['medium']['air_temperature'] = ambient_temperature_c + 273.15
    document['materials'] = [item for item in document['materials'] if item['id'] != 'material/soil']
    document['materials'].append({'id': 'material/air', 'label': '环境空气', 'category': 'fluid'})
    for provenance_path in tuple(document['provenance']):
        if provenance_path.startswith('/materials/material~1soil/'):
            document['provenance'].pop(provenance_path, None)
    document['provenance'].pop('/sections/section~1s1/medium/surface_temperature', None)
    document['provenance']['/sections/section~1s1/medium/material'] = {
        'kind': 'user', 'reference': '空气自由敷设介质：环境空气', 'reviewed': False}
    document['provenance']['/sections/section~1s1/medium/air_temperature'] = {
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
