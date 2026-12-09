"""Prysmian China 0.6/1 kV unarmoured mixed-core catalogue geometry.

Only the selected source rows with both Cu and Al data are represented. This is
a straight round package envelope, not OEM lay, sheath thickness, or wiring assignment.
"""
from math import cos, hypot, isclose, sin, tau

from . import library

_PDF = 'https://cn.prysmian.cn/sites/cn.prysmian.com/files/media/documents/Power%20Cable.pdf'
_PDF_SHA = '1380ef9dd07c169a616af03d47223e56b02768081bda8758336dee577acb0d6a'
_SOURCE = '普睿司曼／德拉克天津《电力电缆》'
_METHOD = ('公开目录的低压分截面结构仅作 CAD 参考。未验证本产品的成缆节距、填充、无屏蔽热路及实际接线；'
           '当前载流量方法不适用于这些草稿。')
_GAP_MM = .1
_DRAFT_METHOD = (
    '导体为直线圆包络，未模拟单丝、绞合或压紧；绝缘径向厚度按目录相邻直径差除以 2。'
    '以等角度布置于同一设计中心圆，按所有绝缘芯对的弦距约束取最小中心圆，任意两绝缘包络至少保留 0.10 mm 名义间隙。'
    '从绝缘芯最大包络半径到目录近似成品半径的剩余空间，等分给 PP 间隙填充的外缘余量和 PVC 外护套厚度；'
    '芯位置、间隙、填充外缘和护套厚度均为 CAD 设计假设，不是厂方构造尺寸。'
)
# Main/aux nominal mm², conductor and insulation diameters (mm), Cu and Al R20 maxima
# (Ω/km), followed by (approximate cable OD, Cu weight, Al weight) for 3+1 then 4+1.
# Checked against the printed p6/p7 rows in the retained source (PDF physical p5).
_REFERENCE = (
    ((70, 35), (9.9, 7.0), (12.3, 9.0), (.27, .52), (.44, .87), (32.7, 2610, 1168), (36.6, 3232, 1377)),
    ((120, 70), (12.9, 9.9), (15.5, 12.3), (.15, .27), (.25, .44), (40.9, 4353, 1780), (46.0, 5541, 2246)),
    ((185, 95), (16.0, 11.5), (19.4, 13.9), (.10, .19), (.16, .32), (49.7, 6563, 2665), (56.1, 8464, 3455)),
    ((240, 120), (18.3, 12.9), (21.9, 15.5), (.08, .15), (.13, .25), (55.7, 8744, 3648), (63.0, 10835, 4277)),
)


def _package_rings(radii, finished_radius):
    """Calculate coordinates in mm, independently of the OEM's unreported arrangement."""
    angles = tuple(index * tau / len(radii) for index in range(len(radii)))
    locations = tuple((cos(angle), sin(angle)) for angle in angles)
    pairs = tuple((i, j) for i in range(len(radii)) for j in range(i + 1, len(radii)))
    centre_radius = max(
        (radii[i] + radii[j] + _GAP_MM) / hypot(locations[i][0] - locations[j][0], locations[i][1] - locations[j][1])
        for i, j in pairs
    )
    centres = tuple((round(centre_radius * x, 9), round(centre_radius * z, 9)) for x, z in locations)
    envelope = max(hypot(x, z) + radius for (x, z), radius in zip(centres, radii))
    clearance = finished_radius - envelope
    if clearance <= 0 or any(
        hypot(centres[i][0] - centres[j][0], centres[i][1] - centres[j][1]) - radii[i] - radii[j] < _GAP_MM - 1e-8
        for i, j in pairs
    ):
        raise ValueError('Round geometry cannot fit the source outer diameter with the declared design clearance')
    return centres, envelope, clearance / 2


def drafts():
    """Return one source-backed draft for each conductor/configuration pair; never run the solver."""
    bundles = []
    for phases, printed in ((3, 6), (4, 7)):
        for designation, metal, label, material_kind in (
            ('YJV', 'cu', '铜', 'copper_bare'),
            ('YJLV', 'al', '铝', 'aluminium'),
        ):
            key = f'lv-prysmian-{designation.lower()}-{phases}p1'
            family = f'普睿司曼 {designation} 0.6/1 kV {phases}+1 芯'
            page = f'PDF 第 5 页／印刷第 {printed} 页，YJV/YJLV {phases}+1 CORES'
            location = f'{page}，{label}列；辅助芯表头为 earth core。{_PDF}#page=5；材料与圆绞构造见同册 PDF 第 4 页（印刷第 4 页）。'
            series = {
                'name': family, 'manufacturer': '普睿司曼／德拉克天津', 'designation': designation, 'cores': phases + 1,
                'u0_v': 600, 'u_v': 1000, 'standards': [], 'common': {}, 'common_basis': {}, 'modelling': {},
                'origin': 'public', 'source': {'title': _SOURCE, 'location': location, 'sha256': _PDF_SHA},
            }
            rows = [
                _row(key, series, phases, index, metal, label, material_kind, page, values)
                for index, values in enumerate(_REFERENCE)
            ]
            bundles.append({'key': key, 'series': series, 'rows': rows, 'cad_only_reason': _METHOD})
    return bundles


def _row(key, series, phases, row_index, metal, label, material_kind, page, values):
    areas, conductor_od, insulation_od, r20_cu, r20_al, three_plus_one, four_plus_one = values
    outer, weight_cu, weight_al = three_plus_one if phases == 3 else four_plus_one
    mass = weight_cu if metal == 'cu' else weight_al
    r20 = r20_cu if metal == 'cu' else r20_al
    layout_key = f'{phases}×{areas[0]}+1×{areas[1]}'
    reference = f'{page}，{layout_key} 行'
    location = f'{reference}，{label}列；辅助芯表头为 earth core。{_PDF}#page=5；材料与圆绞构造见同册 PDF 第 4 页（印刷第 4 页）。'
    name = f"{series['designation']} 0.6/1 kV {layout_key}"
    source = f'{_SOURCE}；{location}；sha256:{_PDF_SHA}。{_DRAFT_METHOD}'
    indices = (0,) * phases + (1,)
    radii = tuple(insulation_od[index] / 2 for index in indices)
    centres, core_envelope, allocation = _package_rings(radii, outer / 2)
    metal_id = f'material/{metal}'
    cores = [
        {'id': f'core/{i + 1}', 'x': x / 1000, 'z': z / 1000,
         'conductor': {'material': metal_id, 'form': 'unspecified', 'nominal_area': areas[index] * 1e-6,
                       'diameter': conductor_od[index] / 1000, 'r20': r20[index] / 1000,
                       'r20_basis': 'manufacturer_limit'},
         'layers': [{'role': 'insulation', 'material': 'material/xlpe',
                     'thickness': (insulation_od[index] - conductor_od[index]) / 2000}]}
        for i, (index, (x, z)) in enumerate(zip(indices, centres))
    ]
    payload = library._validated(
        {'id': 'cable_type/ct1', 'label': name, 'construction': 'multi_core',
         'rating': {'u0': 600, 'u': 1000, 'max_conductor_temperature': {'normal': 363.15}},
         'cores': cores, 'common_layers': [
             {'role': 'filler', 'material': 'material/pp-filler', 'thickness': allocation / 1000},
             {'role': 'oversheath', 'material': 'material/pvc', 'thickness': allocation / 1000},
         ]},
        [{'id': metal_id, 'label': label, 'category': 'conductor', 'standard_kind': material_kind},
         {'id': 'material/xlpe', 'label': 'XLPE', 'category': 'insulation', 'standard_kind': 'XLPE'},
         {'id': 'material/pp-filler', 'label': 'PP 间隙填充', 'category': 'filler'},
         {'id': 'material/pvc', 'label': 'PVC 外护套', 'category': 'polymer', 'standard_kind': 'PVC'}],
    )
    entry = library._entry(f'{key}.{phases}x{areas[0]}-1x{areas[1]}', '1', name, series['name'], 'public', source, payload)
    entry['method_defaults'] = {}
    modeled_outer = entry['summary']['outer_diameter_m'] * 1000
    if not isclose(modeled_outer, outer, abs_tol=1e-8, rel_tol=0):
        raise ValueError('The generated mixed-core geometry does not close to the source outer diameter')

    def field(key, label, unit, value, basis, origin='table'):
        return {'key': key, 'label': label, 'unit': unit, 'value': value, 'origin': origin, 'basis': basis}

    phase, aux = f'{reference}，主芯列', f'{reference}，辅助芯列（目录标为接地芯）'
    derived = '以目录芯径为约束的设计包络，位置和层间余量不是厂家数据'
    structure = [
        field('area', '主芯标称截面', 'mm²', areas[0], phase),
        field('auxiliary_area', '辅助芯标称截面', 'mm²', areas[1], aux),
        field('conductor_diameter', '主芯导体外径', 'mm', conductor_od[0], phase),
        field('auxiliary_conductor_diameter', '辅助芯导体外径', 'mm', conductor_od[1], aux),
        field('insulation_outer_diameter', '主芯绝缘外径', 'mm', insulation_od[0], phase),
        field('auxiliary_insulation_outer_diameter', '辅助芯绝缘外径', 'mm', insulation_od[1], aux),
        field('insulation_thickness', '主芯绝缘径向推导厚度', 'mm', round((insulation_od[0] - conductor_od[0]) / 2, 6), f'{phase}；({insulation_od[0]:g} − {conductor_od[0]:g}) / 2'),
        field('auxiliary_insulation_thickness', '辅助芯绝缘径向推导厚度', 'mm', round((insulation_od[1] - conductor_od[1]) / 2, 6), f'{aux}；({insulation_od[1]:g} − {conductor_od[1]:g}) / 2'),
        field('r20', '主芯 20 °C 最大直流电阻', 'Ω/km', r20[0], f'{phase}，{label}；上限，不是实测'),
        field('auxiliary_r20', '辅助芯 20 °C 最大直流电阻', 'Ω/km', r20[1], f'{aux}，{label}；上限，不是实测'),
        field('outer_diameter', '成品近似外径', 'mm', outer, reference),
        field('weight', '目录参考重量', 'kg/km', mass, f'{reference}，{label}；不是模型质量'),
        field('core_package_outer_diameter', '设计的绝缘芯包络直径', 'mm', 2 * core_envelope, derived, 'series'),
        field('filler_radial_margin', '设计的填充径向余量', 'mm', allocation, derived, 'series'),
        field('oversheath_thickness', '设计的外护套厚度', 'mm', allocation, derived, 'series'),
    ]
    return {
        'ok': True, 'row': row_index, 'key': layout_key, 'name': name, 'area_mm2': areas[0], 'entry': entry, 'structure': structure,
        'closure': {'declared_mm': outer, 'listed_mm': modeled_outer, 'residual_mm': modeled_outer - outer,
                    'tolerance_mm': 1e-8, 'placed_in': None},
        'derivation': {'kind': 'stated', 'note': _DRAFT_METHOD, 'locked_reference': True},
        'warnings': [
            {'code': 'NOMINAL_GEOMETRY_ONLY', 'message': _DRAFT_METHOD},
            {'code': 'AUXILIARY_CORE_LABEL', 'message': '目录把减截面芯标为 earth core，本草稿不指定 N/PE 接法。'},
            {'code': 'RATING_NOT_APPLICABLE', 'message': _METHOD},
        ],
    }
