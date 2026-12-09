"""6/10 kV YJV22 reference pilot: public geometric anchors, explicitly non-OEM splits.

The sealed completion capability only accepts 8.7/15 kV, so this pilot never
relables a case to access that capability. The normal declared-structure builder
closes the model and the sealed three-core steady solver evaluates it separately.
"""
from copy import deepcopy
from decimal import Decimal
from math import pi, sqrt

from . import CoreError, catalogue, library, structure

KEY = 'prysmian-6-10-yjv22-3c-reference'
_PDF19 = 'https://cn.prysmian.com/sites/default/files/atoms/files/Power%20Cable.pdf#page=19'
_SOURCE19 = 'Prysmian／Draka《中压电力电缆》PDF 第19页（印刷页34–35），YJV22 3 CORE，6/6、6/10分组铜列'
_SCREEN_TAPE_MM = Decimal('0.10')
_CONDUCTOR_SCREEN_MM = Decimal('0.60')
_OVERLAP = 0.15
_CLOSURE_ROUNDING_M = 0.00005
_REFERENCE_WARNING = {
    'code': 'ENGINEERING_REFERENCE_ONLY',
    'message': '目录几何与导体 R₂₀ 上限为来源锚点；分层与铜带接触模型为参考假设。不得当作厂家构造、手册载流量或客户验收值。',
}


def _series(sha256):
    modelling = structure.reference_modelling()
    modelling['conductor_form']['reference'] = (
        '参考场景用目录导体外径作紧压圆导体包络；未假定单丝数量、绞向或直径。'
    )
    modelling['core_lay_length']['reference'] = (
        '参考演算采用 CIGRE TB 880:2022 算例 2 成缆节距 2.152 m；不是此型号的厂家数据。'
    )
    modelling['filler_rho']['reference'] = (
        '参考场景把填充与 PVC 内衬均按 6 K·m/W 处理，沿用 IEC 60287-2-1 表 1 参考量及图 6 共同热路；非厂家物性实测。'
    )
    modelling['diameter_rounding'] = {
        'value': _CLOSURE_ROUNDING_M, 'unit': 'm',
        'reference': 'p19 外径列示为 0.1 mm；按半个末位记录，仅用于结构闭合，不作为制造公差。',
    }
    return {
        'name': '6/10 kV YJV22 三芯铜参考模型（目录锚定）', 'manufacturer': '软件参考构造',
        'designation': 'YJV22', 'cores': 3, 'u0_v': 6000, 'u_v': 10000,
        'origin': 'demo', 'standards': [],
        'source': {'title': _SOURCE19, 'location': f'{_PDF19}；无厂家确认，不作产品选型或交付结果。', 'sha256': sha256},
        'common': {
            'conductor_screen_thickness': float(_CONDUCTOR_SCREEN_MM),
            'screen_tape_thickness': float(_SCREEN_TAPE_MM),
            'screen_tape_overlap': _OVERLAP * 100,
            'binder_thickness': 0.2,
            'bedding_thickness': 1.5,
            'armour_tape_width': 50,
        },
        'common_basis': {
            'conductor_screen_thickness': 'p19 未单列；参考场景选内半导电层 0.60 mm，用于分配绝缘前径向尺寸。非厂家层厚。',
            'screen_tape_thickness': 'p19 未列标称厚度；沿用项目 GB/T 12706.2—2020 10.2.3 三芯参考 0.10 mm。非厂家尺寸。',
            'screen_tape_overlap': '沿用已封签工程模型的 15% 名义搭盖假设，用于连续接触等效电阻；没有厂家实际带宽或绕包参数。',
            'binder_thickness': 'p19 未分别给包带／填充厚度；参考场景置 0.20 mm 初始包带，仅用于闭合，剩余按填充处理。',
            'bedding_thickness': 'p19 只有隔离套外径；本参考假定1.50 mm PVC内衬，几何锚定 p19 隔离套外径。',
            'armour_tape_width': 'p19 未列带宽；本参考使用既有结构导入场景 50 mm，并采用声明的钢带间隙比。不是厂家工艺。',
        },
        'modelling': modelling,
    }


def _finish_row(row, key, area, screen, facts, split, model_label):
    entry = row['entry']
    cable = entry['payload']['cable_type']
    cores = cable['cores']
    material = next(item for item in entry['payload']['materials'] if item['id'] == 'material/cu')
    # Same continuous-contact axial equivalent as the sealed engineering model;
    # the explicit assumption here removes any suggestion of factory Rs20.
    # Dmean is full diameter through the middle of the copper tape envelope.
    dmean = float((screen - _SCREEN_TAPE_MM * 2) / 1000)
    dc_screen = float(screen / 1000)
    tape = float(_SCREEN_TAPE_MM / 1000)
    lay = cable['core_lay_length']
    lay_factor = sqrt(1 + (pi * 1.29 * dc_screen / lay) ** 2)
    r20_screen = material['electrical_resistivity_20'] * lay_factor / (pi * dmean * tape / (1 - _OVERLAP))
    for core in cores:
        shield = next(layer for layer in core['layers'] if layer['role'] == 'metallic_screen')
        shield.update(longitudinal_r20=r20_screen, longitudinal_resistance_basis='dc')
        # Width is absent. The kernel's honest CAD fallback is a radial tape
        # envelope, not a manufactured helical shape.
        shield.pop('tape_application', None)

    fitted = library._validated(cable, entry['payload']['materials'])
    screen_model = ('铜带纵向电阻按连续接触参考模型推导：'
                    'R₂₀=ρ₂₀·C_LL/[πd_mean·t/(1−搭盖率)]；'
                    f'取径向包络0.20 mm、单带0.10 mm、15%搭盖、参考节距{lay:g} m得{r20_screen:.6g} Ω/m。'
                    '该值非厂家实测；缺带宽时 CAD 只画铜带包络。')
    source = f'{entry["source"]}。{facts}{split}{screen_model}'
    row['entry'] = library._entry(f'{key}.3x{area}', '1', entry['name'], entry['family'], 'demo', source, fitted)
    row['derivation'].update(locked_reference=True, note=(
        f'{model_label}：保留原表直接列示的宏观尺寸和导体 R₂₀ 上限；'
        '计算分层取决于列明的假设，同外径闭合不等于层厚经厂家确认。'
        f'{facts}{split}{screen_model}'
    ))
    row['warnings'].append(deepcopy(_REFERENCE_WARNING))
    return row


def _armoured_one(series, facts):
    area = facts['area']
    dc, r20, insulation_od, screen, separator_od, single_armour, armour_catalogue, outer = (
        Decimal(str(facts[key])) for key in (
            'conductor_diameter', 'r20_max:YJV22', 'diameter_over_insulation', 'diameter_over_metallic_screen',
            'diameter_over_separation_sheath', 'armour_tape_thickness', 'diameter_over_armour', 'outer_diameter',
        )
    )
    weight = facts['weight:YJV22']
    armour_reference = separator_od + 4 * single_armour
    if abs(armour_catalogue - armour_reference) > Decimal('0.11'):
        raise CoreError('REFERENCE_ARMOUR_ENVELOPE_MISMATCH', (
            f'目录铠装外径 {armour_catalogue} mm 与两条单带标称厚度形成的设计包络 {armour_reference} mm 不闭合。'
        ))
    ins = (insulation_od - dc) / 2 - _CONDUCTOR_SCREEN_MM
    outer_semicon = (screen - insulation_od) / 2 - _SCREEN_TAPE_MM * 2
    radial_sheath = (outer - armour_reference) / 2
    row_decl = deepcopy(series)
    row_decl['common'].update(insulation_thickness=float(ins), insulation_screen_thickness=float(outer_semicon),
                              oversheath_thickness=float(radial_sheath))
    original = (f'p19 3×{area}：导体外径 {dc} mm、R₂₀ 上限 {r20} Ω/km、绝缘外径约 {insulation_od} mm、屏蔽外径约 {screen} mm、'
                f'隔离套外径 {separator_od} mm、钢带标称厚度 {single_armour} mm、铠装外径 {armour_catalogue} mm、'
                f'成品外径约 {outer} mm、铜电缆近似重量 {weight} kg/km。')
    split = (f'p19 边界内参考拆分：内半导电取0.60 mm，绝缘 {ins} mm、外半导电 {outer_semicon} mm由直径差计算，'
             '扣除0.20 mm铜带包络；填充与假定1.50 mm内衬闭合至目录隔离套外径。'
             f'按两条单带绕包，径向取2×{single_armour} mm形成模型铠装外径 {armour_reference} mm；'
             f'保留目录 {armour_catalogue} mm 原值，不用直径差推钢层厚。以模型层边界和成品名义直径推外套 {radial_sheath} mm。')
    row_decl['common_basis'].update(insulation_thickness=split, insulation_screen_thickness=split, oversheath_thickness=split)
    inputs = {'area': area, 'conductor_diameter': float(dc), 'r20': float(r20), 'outer_diameter': float(outer),
              'weight': weight, 'armour_tape_thickness': float(single_armour)}
    basis = {name: f'{_SOURCE19}，3×{area} 行。{original}' for name in inputs}
    row = structure.build(row_decl, [inputs], [basis])['rows'][0]
    if not row['ok']:
        error = row['error']
        raise CoreError(error['code'], error['message'], error.get('path'))
    return _finish_row(row, KEY, area, screen, original, split, '双钢带三芯参考模型')


def drafts():
    # One preserved source anchors both the separation and armour envelopes.
    evidence = catalogue.tables('prysmian_mv_steel_tape_evidence')
    provenance = evidence['source']
    table = next(item for item in evidence['tables'] if item['id'] == 'three-core-steel-tape')
    fields = [column[0] for column in table['columns']]
    declaration = _series(provenance['sha256'])
    rows, excluded = [], []
    for index, row in enumerate(item for item in table['rows'] if item[0] == '6/6, 6/10' and item[1] in (240, 300)):
        try:
            prepared = _armoured_one(declaration, dict(zip(fields, row)))
            prepared['row'] = index
            rows.append(prepared)
        except CoreError as error:
            excluded.append({'area_mm2': row[1], 'error': error.as_dict()})
    return [{'key': KEY, 'series': declaration, 'rows': rows, 'excluded': excluded}]
