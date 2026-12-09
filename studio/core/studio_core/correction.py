"""GB 50217 correction of a rating the studio already holds.

The sealed method `cablesim.gb50217-correction` converts one single-cable baseline current to the actual ambient temperature
and parallel laying with coefficients it looks up in the standard basis, each with its page and digest. This module composes
the actual conditions into the document the method reads, hands over the baseline with its evidence and writes the method
card. It holds no coefficient and no formula.
"""
from copy import deepcopy
from math import isfinite

from pydantic import ValidationError

from cablesim_sdk.domain import CableType, DomainDocument
from cablesim_sdk.validation import FieldValueError

from . import CoreError, methods, runner, scene

PLUGIN = 'cablesim.gb50217-correction'
CAPABILITY = 'steady-rating'
ARTIFACT = 'x-cablesim.gb50217-correction'
METHOD = 'gb50217.correction'


def release_digest(capability=CAPABILITY):
    """The release of the standard basis the method is sealed against, as its own contract declares it; the method refuses another."""
    return runner.capability(PLUGIN, capability)['parameter_schema']['properties']['basis_release_digest']['default']


def card(run, artifact, method_id=METHOD, *, external=False):
    """The method card stored with a correction: method, scope, assumptions, validation and the tier of this configuration."""
    spec = runner.capability(run['plugin_id'], run['capability'])
    method = next(item for item in methods.METHODS if item['id'] == method_id)
    basis = ['基准来自工程师核对的原件；引用位置与原件摘要随此次校正保存，不是独立直算或产品批准。' if external else
             '基准载流量取自工程里保存的一条 IEC 60287 单回路运行记录，由工程师确认条件，不是厂家保证值。',
             '系数取自标准依据库：' + '；'.join(artifact['clauses']) + '；每个系数的原件页码和摘要保存在记录里。',
             '插件自带的手算核对（400 A 的合成基准乘表系数：436、390.6、326.4、427.28 A，以及 D.0.2 的公式）只验证系数的运算，'
             '没有整链的公开算例，因此分档为“参考”。']
    if external:
        basis[-1] = '封签插件对表格系数有独立手算核对；外部基准未经软件独立验证。结果分档为“参考”。'
    assumptions = (
        ['基准为同型号、同正常温限、同频率和电压的单根空气额定值，未按分组或日照校正。',
         'D.0.7 已使用同温度户内空气基准，只乘无遮阳系数。'] if method_id == 'gb50217.outdoor' else
        ['基准为同型号、同正常温限、同频率和电压的单根 40 °C 空气额定值，未按分组校正。',
         '结果为同时等负荷的每回路允许电流，不加总；表外排列不外推。'] if external else
        ['基准是单根电缆、同型号、同正常导体温限、同中心埋深的结果；已经按并列分组修正过的基准不能再乘并列系数。',
         '并列的校正结果是所有回路等负荷时每根电缆的允许电流，不是各回路电流之和。',
         '表外的土壤热阻率、根数和间距不插值、不外推，直接拒绝；D.0.3 只用于 GB 50217 表 C.0.1-2 的基准。'])
    return {
        'method': method['title'], 'family': method['family'], 'summary': method['summary'],
        'plugin': f"{run['plugin_id']} {run['plugin_version']}", 'capability': run['capability'],
        'method_version': run['method_version'], 'manifest_sha256': run['manifest_sha256'],
        'standards': artifact['clauses'], 'scope': [*spec['limitations'], artifact['scope']],
        'assumptions': assumptions,
        'validation': {'level': spec['validation']['level'], 'cases': spec['validation']['cases'], 'this_configuration': basis},
        'tier': {'tier': 'reference', **methods.TIERS['reference'], 'basis': basis},
    }


def apply_document(document, baseline):
    """The baseline current corrected to the conditions of `document`, the actual ones, in the form the method reads them.

    `baseline` is {current_a, ambient_c, soil_thermal_resistivity, depth_m, source, sha256, page?, kind?, confirmed}: the
    single-cable result it stands on and where to find it. `kind` is `manufacturer` for a saved or published value, or
    `gb_c012` for a value of GB 50217 table C.0.1-2 itself. The method refuses a baseline that a person has not confirmed.
    """
    if baseline.get('confirmed') is not True:
        raise CoreError('BASELINE_UNCONFIRMED', '基准载流量的条件须由工程师核对确认后才能校正。', '/baseline/confirmed')
    parameters = {
        'baseline_current_a': baseline['current_a'], 'baseline_ambient_k': baseline['ambient_c'] + 273.15,
        'baseline_soil_rho': baseline['soil_thermal_resistivity'], 'baseline_kind': baseline.get('kind', 'manufacturer'),
        'baseline_source': baseline['source'], 'baseline_sha256': baseline['sha256'], 'baseline_page': baseline.get('page', 1),
        'baseline_depth_m': baseline['depth_m'], 'baseline_reviewed': True, 'basis_release_digest': release_digest()}
    return run_document(document, parameters)


def run_document(document, parameters, capability=CAPABILITY, method_id=METHOD, *, external=False):
    cases = [{'case_id': 'correction', 'input': document, 'parameters': parameters}]
    run = runner.run(PLUGIN, capability, cases)
    case = run['cases'][0]
    if case['status'] != 'succeeded':
        error = case.get('error') or {}
        raise CoreError(error.get('code', 'CORRECTION_FAILED'), error.get('message', '校正没有给出结果。'), error.get('field') or error.get('path'))
    artifact = case['artifacts'][ARTIFACT]
    return {'kind': 'correction', 'plugin_id': run['plugin_id'], 'plugin_version': run['plugin_version'], 'capability': run['capability'],
            'method_version': run['method_version'], 'manifest_sha256': run['manifest_sha256'], 'request_sha256': run['request_sha256'],
            'core_run_id': run['run_id'], 'environment': run['environment'], 'request': {'cases': cases}, 'result': {'cases': run['cases']},
            'correction': artifact, 'method_card': card(run, artifact, method_id, external=external), 'document': document, 'parameters': parameters}


def apply(scene_input, baseline):
    """The same, for the actual conditions a project states: cable, laying and conditions composed into the document."""
    composed = scene.compose(scene_input.get('name') or '未命名工程', scene_input['cable'], scene_input['installation'], scene_input['conditions'])
    return apply_document(composed['document'], baseline)


def _positive(value, field, maximum):
    if type(value) not in (float, int) or not 0 < value <= maximum or not isfinite(value):
        raise CoreError('AIR_CORRECTION_INPUT', f'请输入大于 0 且不超过 {maximum:g} 的有限数值。', '/' + field)
    return value


def air_document(cable, actual):
    """An explicit single-cable/group/bridge snapshot, never reinterpret underground project geometry."""
    model = deepcopy(cable['payload']['cable_type'])
    spec = CableType.model_validate(model)
    diameter = 2 * spec.radius()
    layout = actual['arrangement']
    tray = layout in ('ladder', 'tray')
    count, layers = actual['count_per_layer'], actual['layer_count']
    if layout not in ('single', 'group', 'ladder', 'tray', 'outdoor'):
        raise CoreError('AIR_CORRECTION_INPUT', '请选择支持的空气敷设形式。', '/arrangement')
    if model['construction'] != 'three_core' or len(model['cores']) != 3:
        raise CoreError('AIR_CORRECTION_SCOPE', '本入口只接受单回路一根的三芯电缆，不把单芯或 3+1 芯套进三芯方法。', '/cable')
    if type(count) is not int or type(layers) is not int or not 1 <= count <= 100 or not 1 <= layers <= 4:
        raise CoreError('AIR_CORRECTION_INPUT', '每层 1–100 根，层数 1–4。', '/count_per_layer')
    if tray and count < 7 or layout == 'group' and (count < 2 or layers != 1) or layout in ('single', 'outdoor') and (count != 1 or layers != 1):
        raise CoreError('AIR_CORRECTION_SCOPE', '单根须为 1 层 1 根；水平并列须为 1 层多根；梯架和托盘每层至少 7 根。', '/count_per_layer')
    horizontal = actual.get('horizontal_center_spacing_m')
    if layout == 'group':
        horizontal = _positive(horizontal, 'horizontal_center_spacing_m', 100)
        if horizontal < diameter - 1e-12:
            raise CoreError('AIR_CORRECTION_INPUT', '水平中心距不能小于电缆外径。', '/horizontal_center_spacing_m')
    elif horizontal is not None:
        raise CoreError('AIR_CORRECTION_INPUT', '只有水平并列需要填中心距。D.0.6 各层须水平接触。', '/horizontal_center_spacing_m')
    else:
        horizontal = diameter if tray else 0
    vertical = actual.get('vertical_center_spacing_m')
    if layers > 1:
        vertical = _positive(vertical, 'vertical_center_spacing_m', 100)
        if vertical < diameter - 1e-12:
            raise CoreError('AIR_CORRECTION_INPUT', '垂直中心距不能使相邻层重叠。', '/vertical_center_spacing_m')
    elif vertical is not None:
        raise CoreError('AIR_CORRECTION_INPUT', '单层无需填写垂直中心距。', '/vertical_center_spacing_m')
    else:
        vertical = 0
    voltage = _positive(actual['voltage_v'], 'voltage_v', 10000)
    if not spec.rating.u or voltage > spec.rating.u:
        raise CoreError('AIR_CORRECTION_SCOPE', '实际系统电压不能高于型号额定线电压，且型号额定值必须明确。', '/voltage_v')
    if layout == 'outdoor' and (voltage != spec.rating.u or voltage not in (1000, 6000)):
        raise CoreError('AIR_CORRECTION_SCOPE', 'D.0.7 要求实际和型号额定线电压同为 1 kV 或 6 kV。', '/voltage_v')
    frequency = _positive(actual['frequency_hz'], 'frequency_hz', 65)
    if frequency < 45:
        raise CoreError('AIR_CORRECTION_SCOPE', '本入口仅接受 45–65 Hz 工频。', '/frequency_hz')
    ambient = actual['ambient_c']
    limit = spec.rating.max_conductor_temperature.get('normal')
    if type(ambient) not in (int, float) or not limit or not -273.15 < ambient < limit - 273.15:
        raise CoreError('AIR_CORRECTION_INPUT', '空气温度须高于绝对零度且低于型号正常导体温限。', '/ambient_c')
    if len(actual['layout_source'].strip()) < 4:
        raise CoreError('AIR_CORRECTION_INPUT', '请填写该实际布置与通风条件的来源。', '/layout_source')

    circuits, placements, enclosures, currents = [], [], [], {}
    reference = dict(kind='user', reference=actual['layout_source'], reviewed=actual.get('confirmed') is True)
    model_ref = dict(kind='asset', reference=f"型号 {cable['name']} · {cable['version']} · sha256:{cable['content_sha256']}；{cable['source']}", reviewed=False)
    provenance = {'/cable_types/0': model_ref, '/sections/0': reference}
    medium = {'air_temperature': ambient + 273.15, 'ventilation': 'natural'}
    if tray:
        # Confirmation expressly covers no sunshine / imposed air motion. Never use these for outdoor D.0.7.
        medium.update(solar_irradiance=0., wind_speed=0.)
    for layer in range(layers):
        enclosure = f'enclosure/tray{layer + 1}' if tray else None
        z = layer * vertical
        members = []
        for col in range(count):
            i = len(circuits)
            instance, circuit = f'cable/c{i + 1}', f'circuit/c{i + 1}'
            members.append(instance)
            circuits.append(dict(id=circuit, label=f'回路 {i + 1}', cable_type=model['id'],
                system=dict(kind='ac_three_phase', voltage=voltage, frequency=frequency),
                cables=[dict(id=instance, phase='L1L2L3', parallel_index=1)], bonding=dict(kind='unspecified')))
            # No operating temperature is calculated or represented by this neutral load.
            currents[circuit] = 0.
            placements.append(dict(cable=instance, x=col * horizontal, z=z, enclosure=enclosure))
            provenance[f'/circuits/{i}'] = reference
        if enclosure:
            enclosures.append(dict(id=enclosure, type='tray', x=0., z=z, contains=members))
    document = dict(schema_version='cablesim.domain/1', name='GB 50217 空气敷设校正', cable_types=[model],
        materials=deepcopy(cable['payload']['materials']), circuits=circuits,
        sections=[dict(id='section/air', label=layout, kind='air', length=1., medium=medium, enclosures=enclosures,
                       placements=placements, layout_template=dict(arrangement=layout))],
        load_cases=[dict(id='load/reference', kind='steady', currents=currents)], provenance=provenance)
    try:
        DomainDocument.model_validate(document)
    except (ValidationError, FieldValueError) as exc:
        raise CoreError('AIR_CORRECTION_INPUT', str(exc), '/arrangement') from None
    return document, diameter


def apply_air(cable, actual, baseline, preview=False):
    document, diameter = air_document(cable, actual)
    outdoor = actual['arrangement'] == 'outdoor'
    standard_ambient = actual['ambient_c'] if outdoor else 40.
    if baseline['ambient_c'] != standard_ambient:
        raise CoreError('AIR_CORRECTION_BASELINE',
                        'D.0.7 的户内空气基准必须与实际户外空气同温。' if outdoor else '附录 D 的室内空气基准必须是 40 °C。',
                        '/baseline_ambient_c')
    if preview:
        return {'diameter_m': diameter, 'cable_count': len(document['circuits'])}
    if baseline.get('confirmed') is not True or actual.get('confirmed') is not True:
        raise CoreError('BASELINE_UNCONFIRMED', '须核对基准与实际敷设后才可校正。', '/confirmed')
    capability = 'outdoor-unshaded-rating' if outdoor else CAPABILITY
    parameters = dict(baseline_current_a=baseline['current_a'], baseline_ambient_k=baseline['ambient_c'] + 273.15,
                      baseline_source=baseline['source'], baseline_sha256=baseline['sha256'], baseline_page=baseline['page'],
                      baseline_reviewed=True, basis_release_digest=release_digest(capability))
    if outdoor:
        parameters.update(baseline_environment='indoor_air_at_outdoor_ambient',
                          outdoor_exposure_source=actual['layout_source'], outdoor_unshaded_confirmed=True)
    else:
        # Sealed legacy parameter envelope requires these positive soil placeholders;
        # the air branch does not consume them or use them to generate any coefficient.
        parameters.update(baseline_soil_rho=1., baseline_depth_m=1., baseline_kind='manufacturer')
        if actual['arrangement'] in ('ladder', 'tray'):
            parameters.update(tray_kind=actual['arrangement'], tray_layout_source=actual['layout_source'], tray_layout_confirmed=True)
    return run_document(document, parameters, capability, 'gb50217.outdoor' if outdoor else METHOD, external=True)
