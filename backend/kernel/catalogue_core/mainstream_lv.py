"""Prysmian 0.6/1 kV single-core public catalogue envelopes (not released designs)."""
from decimal import Decimal
from math import isclose

from . import library, structure

_PDF = 'https://cn.prysmian.cn/sites/cn.prysmian.com/files/media/documents/Power%20Cable.pdf'
_PDF_SHA = '1380ef9dd07c169a616af03d47223e56b02768081bda8758336dee577acb0d6a'
_SOURCE = '普睿司曼／德拉克天津《电力电缆》'
_PAGE = 'PDF 第 3 页（印刷第 2–3 页），YJV/YJLV 1 CORE 表'
_DERIVATION = ('按目录所列导体、绝缘及电缆直径建三个同心包络。绝缘与外护套径向厚度仅为相邻直径之差除以 2，'
               '不代表实测值或最小厚度；外径按目录近似值。导体是整束外包络，不代表实心或真实单线。')
_WARNINGS = [
    {'code': 'NOMINAL_GEOMETRY_ONLY', 'message': '公示结构尺寸草稿，不是厂方图纸、实测或工程批准；未公开单线根数、直径及绞距。'},
    {'code': 'RATING_NOT_APPLICABLE', 'message': '不在当前 IEC 60287 稳态工程方法的低压适用范围内；目录 R20 为上限，未提供求解所需材料参数。'},
]
# Area, Ø conductor, Ø insulation, approximate outer Ø (mm), Cu/Al max R20 (Ω/km), Cu/Al reference mass (kg/km).
_ROWS = (
    (70, '9.9', '12.3', '16.2', '0.27', '0.44', 756, 306),
    (120, '12.9', '15.5', '19.4', '0.15', '0.25', 1243, 525),
    (185, '16.0', '19.4', '23.3', '0.10', '0.16', 1870, 765),
    (240, '18.3', '21.9', '25.8', '0.08', '0.13', 2410, 957),
)


def drafts():
    """Produce fresh draft bundles without network, compute, or persistence."""
    bundles = []
    for model, material, label, standard in (
        ('YJV', 'cu', '铜', 'copper_bare'),
        ('YJLV', 'al', '铝', 'aluminium'),
    ):
        family = f'普睿司曼 {model} 0.6/1 kV 单芯'
        series = {'name': family, 'manufacturer': '普睿司曼／德拉克天津', 'designation': model, 'cores': 1,
                  'u0_v': 600, 'u_v': 1000, 'standards': ['IEC 60502-1', 'GB/T 12706.1'],
                  'common': {}, 'common_basis': {}, 'modelling': {}, 'origin': 'public',
                  'source': {'title': _SOURCE, 'location': f'{_PAGE}，{label}列；{_PDF}#page=3', 'sha256': _PDF_SHA}}
        rows = [_row(series, material, label, standard, index, item) for index, item in enumerate(_ROWS)]
        bundles.append({'key': f'lv-prysmian-{model.lower()}', 'series': series, 'rows': rows})
    return bundles


def _row(series, material, label, standard, index, item):
    area, dc, di, do, rc, ra, wc, wa = item
    conductor, insulated, outer, r20 = map(Decimal, (dc, di, do, rc if material == 'cu' else ra))
    if not (0 < conductor < insulated < outer and r20 > 0):
        raise ValueError(f'Inconsistent factory envelope at 1×{area}')
    ti, ts = (insulated - conductor) / 2, (outer - insulated) / 2
    exact = f'{_PAGE}，1×{area} 行 {label}列'
    name = f"{series['designation']} 0.6/1 kV 1×{area}"
    conductor_id = f'material/{material}'
    payload = library._validated(
        {'id': 'cable_type/ct1', 'label': name, 'construction': 'single_core',
         'rating': {'u0': 600, 'u': 1000, 'max_conductor_temperature': {'normal': 363.15}},
         'cores': [{'id': 'core/1', 'x': 0, 'z': 0, 'layers': [],
                    'conductor': {'material': conductor_id, 'form': 'unspecified', 'nominal_area': area * 1e-6,
                                  'diameter': float(conductor / 1000), 'r20': float(r20 / 1000),
                                  'r20_basis': 'manufacturer_limit'}}],
         'common_layers': [{'role': 'insulation', 'material': 'material/xlpe', 'thickness': float(ti / 1000)},
                           {'role': 'oversheath', 'material': 'material/pvc', 'thickness': float(ts / 1000)}]},
        [{'id': conductor_id, 'label': label, 'category': 'conductor', 'standard_kind': standard},
         {'id': 'material/xlpe', 'label': 'XLPE', 'category': 'insulation', 'standard_kind': 'XLPE'},
         {'id': 'material/pvc', 'label': 'PVC 外护套', 'category': 'polymer', 'standard_kind': 'PVC'}])
    source = f'{_SOURCE}；{exact}；{_PDF}#page=3；sha256:{_PDF_SHA}。{_DERIVATION}'
    entry = library._entry(f"lv-prysmian-{series['designation'].lower()}.{area}", '1', name, series['name'], 'public', source, payload)
    # Remove unrelated inherited steady (e.g. ks/kp, duct constants) defaults from public geometry-only drafts.
    entry['method_defaults'] = {}
    built = entry['summary']['outer_diameter_m'] * 1000
    if not isclose(built, float(outer), rel_tol=0, abs_tol=1e-9):
        raise ValueError(f'Nominal envelope did not close at 1×{area}')

    def value(key, amount, note):
        field_label, unit, *_ = structure.FIELDS[key]
        return {'key': key, 'label': field_label, 'unit': unit, 'value': float(amount), 'origin': 'table', 'basis': note}

    values = [value('area', area, exact), value('conductor_diameter', conductor, exact),
              {'key': 'insulation_outer_diameter', 'label': '绝缘外径', 'unit': 'mm', 'value': float(insulated),
               'origin': 'table', 'basis': exact},
              value('outer_diameter', outer, f'{exact}；近似值'),
              value('insulation_thickness', ti, f'{exact}；(绝缘外径 {di} − 导体直径 {dc}) / 2，导出值'),
              value('oversheath_thickness', ts, f'{exact}；(电缆近似外径 {do} − 绝缘外径 {di}) / 2，导出值'),
              value('r20', r20, f'{exact}；20 °C 最大直流电阻，非实测'),
              value('weight', wc if material == 'cu' else wa, f'{exact}；目录参考重量，不是包络模型的计算重量')]
    return {'ok': True, 'row': index, 'key': str(area), 'name': name, 'area_mm2': area, 'entry': entry,
            'structure': values,
            'closure': {'declared_mm': float(outer), 'listed_mm': float(outer), 'residual_mm': 0,
                        'tolerance_mm': 0, 'placed_in': None},
            'derivation': {'kind': 'stated', 'note': _DERIVATION}, 'warnings': [dict(item) for item in _WARNINGS]}
