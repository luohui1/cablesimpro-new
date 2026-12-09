"""Method cards and trust tiers.

A tier states how far the method is validated for the configuration that was actually
computed. It is decided from the saved input, never from the result, and it says nothing
about the quality of the cable data, which is reported separately.
"""
from itertools import combinations
from math import hypot, isclose

from cablesim_sdk.domain import CableType
from . import runner

IEC = 'cablesim.iec60287'
STEADY = 'steady-rating'
TIERS = {
    'deliverable': {'label': '整链对照', 'meaning': '有同类布置的公开算例整链对照。此为方法证据档，不是该工程已验证、已批准或可直接交付；工程师仍须核对输入和适用性。'},
    'reference': {'label': '参考', 'meaning': '当前配置只能借用相关算例、局部核验或历史口径；不等于同工况验证，更不代表工程批准。'},
    'exploratory': {'label': '探索', 'meaning': '缺少相应的方法验证证据，结果只用于探索，不代表工程批准。'},
}
METHODS = [{
    'id': 'iec60287.steady', 'plugin': IEC, 'capability': STEADY, 'title': 'IEC 60287 稳态载流量',
    'family': '标准解析',
    'summary': '按 IEC 60287-1-1 / 2-1:2023 求稳态温度场的解析解：导体、护套、介质损耗经电缆各层热阻与土壤外部热阻散到地表，'
               '反求导体恰好到温限时的电流。',
    'answers': ['允许电流（载流量）', '给定负荷下的导体、护套、表面温度', '各项损耗与各段热阻'],
    'inputs': ['电缆结构与材料（含 20 °C 导体直流电阻）', '敷设位置、埋深、间距与管道尺寸', '土壤热阻率与地表温度',
               '护套接地方式', '集肤 / 邻近效应系数 ks、kp'],
    'cost': '单次约 2 s，本机计算',
}, {
    'id': 'gb50217.correction', 'plugin': 'cablesim.gb50217-correction', 'capability': 'steady-rating', 'title': 'GB 50217 载流量校正',
    'family': '标准校正',
    'summary': '按 GB 50217—2018 附录 D，把一个单根的基准载流量换算到实际的环境温度和并列敷设：系数取自标准依据库，每个都带条款和页码，'
               '校正后的载流量等于基准值乘各系数。这是查表换算，不是热路计算。',
    'answers': ['校正后的允许电流', '环境温度系数、并列或桥架系数及其条款和页码'],
    'inputs': ['单根基准载流量：须有出处，并由工程师确认条件', '基准条件：土壤 25 °C 或空气 40 °C，同一中心埋深，同一土壤热阻率',
               '实际环境温度、并列根数与净距（或中心距）、系统线电压（10 kV 及以下）', '三芯电缆，每回路一根',
               '可选 D.0.6：明确梯架或托盘及出处，保存 1–4 层、每层至少 7 根水平接触且各层排列一致的实际几何'],
    'cost': '单次约 3 s，本机计算',
}, {
    'id': 'gb50217.outdoor', 'plugin': 'cablesim.gb50217-correction', 'capability': 'outdoor-unshaded-rating',
    'title': 'GB 50217 户外无遮阳校正', 'family': '标准校正',
    'summary': '仅将已按实际户外环境温度取得的户内空气单根载流量乘以表 D.0.7 的原值；不再叠加温度、土壤、并列或桥架系数。',
    'answers': ['户外明敷无遮阳的参考允许电流', 'D.0.7 原单元格、条件和完整出处'],
    'inputs': ['一个空气截面、一个三相回路的一根三芯电缆，额定和实际线电压同为 1 kV 或 6 kV',
               '三个芯相同且有来源的表内标称截面；基准温度等于保存的实际空气温度，正常温限相同',
               '明确的基准原件、页码、摘要及人工核对；户外明敷无遮阳和自然通风的明确来源',
               '不填写默认辐照或零风速；单芯、表内空格、量化日照或风速、分组和外部热源明确拒绝'],
    'cost': '单次查表，本机计算；仅标准参考校正，不是厂家保证值',
}]


def catalogue():
    cards = []
    for method in METHODS:
        manifest, _ = runner.manifest(method['plugin'])
        spec = runner.capability(method['plugin'], method['capability'])
        cards.append({**method, 'plugin_version': manifest['version'], 'method_version': spec['method_version'],
                      'validation_level': spec['validation']['level'], 'validation_cases': spec['validation']['cases'],
                      'limitations': spec['limitations'], 'tiers': TIERS})
    return cards


def _sheath_forms(cable):
    layers = [layer for core in cable['cores'] for layer in core['layers']] + cable['common_layers']
    return {layer.get('form') for layer in layers if layer['role'] == 'metallic_sheath'}


def _same(value, expected):
    # Round-trip floating point noise only: this is not an engineering tolerance.
    return type(value) in (int, float) and isclose(value, expected, rel_tol=0, abs_tol=1e-9)


def _equilateral(placements, pitch):
    return len(placements) == 3 and all(
        _same(hypot(left['x'] - right['x'], left['z'] - right['z']), pitch)
        for left, right in combinations(placements, 2)
    )


def _case_02_geometry(document, section, cable_diameter, parameters):
    """Matches the documented Case 0-2 duct assembly, not arbitrary Studio pipe templates."""
    # TB 880:2022 Case 0-2, pp.83–87; bundled primitive input in
    # plugins/cablesim.simulation/validation/cases/tb880-ducts.json.
    # Initial air temperature is an iteration seed, not part of the physical law.
    inner, outer, rho = .1194, .14, 3.5
    law = parameters.get('duct') or {}
    if not _same(cable_diameter, .0755) or not all(
        _same(law.get(key), value) for key, value in {'u': 1.87, 'v': .312, 'y_per_k': .0037}.items()
    ):
        return False
    positions = section.get('placements') or []
    ducts = {duct['id']: duct for duct in section.get('enclosures') or []}
    materials = {material['id']: material for material in document['materials']}
    if len(ducts) != 3 or not _equilateral(positions, outer):
        return False
    for point in positions:
        duct = ducts.get(point.get('enclosure'))
        if (not duct or duct.get('type') != 'duct' or duct.get('contains') != [point['cable']]
                or not _same(duct.get('inner_diameter'), inner) or not _same(duct.get('outer_diameter'), outer)
                or not _same(duct.get('x'), point['x']) or not _same(duct.get('z'), point['z'])
                or not _same(materials.get(duct.get('material'), {}).get('thermal_resistivity'), rho)):
            return False
    return True


def tier(document, parameters):
    """Tier and the limits of the evidence behind the composed inputs; never authorizes delivery."""
    cable, section = document['cable_types'][0], document['sections'][0]
    template = (section.get('layout_template') or {}).get('kind')
    weak = []
    if parameters.get('reference_basis') == 'tb880_reference':
        weak.append('TB 880 历史参考口径仅核对原报告约定；不能当作 IEC 2023 工程结论。')
    if cable['construction'] != 'single_core':
        weak.append('三芯分支：六种直埋 / 排管手算核对，TB 880 算例 2 的热阻与钢丝损耗、算例 10 的钢带损耗只对照了组件，没有整链公开算例。')
    if len(document['circuits']) > 1:
        weak.append('多回路：回路间互热按镜像法叠加，与闭式解析解自洽，没有公开算例的整链对照。')
    if section.get('backfill'):
        weak.append('矩形回填 / 包封：现行口径核对了 IEC 60287-2-1:2023 表 2；TB 880 算例 0-3 的旧版等效回填半径复现不可互换。')
    if 'corrugated' in _sheath_forms(cable):
        weak.append('皱纹金属护套：缓冲层与间隙的有效热阻率是工程师给定的参考值，不是厂家试验值。')
    if any(key in parameters for key in ('per_cable_losses', 'external_loss_artifact', 'external_loss_reference')):
        weak.append('电损耗系数由外部给定，本方法未核对其来源。')
    if weak:
        return {'tier': 'reference', **TIERS['reference'], 'basis': weak}

    diameter = 2 * CableType.model_validate(cable).radius()
    if section.get('enclosures'):
        if template == 'ducts' and _case_02_geometry(document, section, diameter, parameters):
            basis = ['当前管径 119.4/140 mm、电缆外径 75.5 mm、管间相切、管材热阻率和空气隙常数与 TB 880 算例 0-2 同类；原算例已做整链复现。']
        else:
            weak.append('TB 880 算例 0-2 只核对指定管径、缆径、相切间距和热阻配置；不能把该算例外推至当前排管。')
    elif template == 'flat':
        weak.append('TB 880 算例 0-3 是平排穿管并混凝土包封；护套损耗公式可参照，但不能作为当前直埋平排的整链验证。')
    elif template == 'trefoil' and _equilateral(section.get('placements') or [], diameter):
        basis = ['TB 880 算例 0-1 对照了接触品字形直埋的整链，含外部热阻精确根式、单端接地与 GP31 涡流变体；不代表当前工程结果已核验。']
    else:
        weak.append('TB 880 算例 0-1 的整链证据限于相切品字形直埋；留间隔品字形等不同布置只有相关公式和局部核对。')
    if weak:
        return {'tier': 'reference', **TIERS['reference'], 'basis': weak}
    return {'tier': 'deliverable', **TIERS['deliverable'], 'basis': basis}


def card(document, parameters, run, trace=None):
    """The method card stored with a run: method, scope, assumptions, validation."""
    method = METHODS[0]
    spec = runner.capability(run['plugin_id'], run['capability'])
    level = tier(document, parameters)
    return {
        'method': method['title'], 'family': method['family'], 'summary': method['summary'],
        'plugin': f"{run['plugin_id']} {run['plugin_version']}", 'capability': run['capability'],
        'method_version': run['method_version'], 'manifest_sha256': run['manifest_sha256'],
        'standards': (trace or {}).get('sources', []),
        'scope': spec['limitations'],
        'assumptions': [*(trace or {}).get('decisions', []),
                        *([trace['electrical_basis']] if trace and trace.get('electrical_basis') else []),
                        *([trace['result_scope']] if trace and trace.get('result_scope') else [])],
        'validation': {'level': spec['validation']['level'], 'cases': spec['validation']['cases'],
                       'this_configuration': level['basis']},
        'tier': level,
    }
