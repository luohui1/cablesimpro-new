"""Read exact low-voltage manufacturer catalogue ratings; no calculation or extrapolation."""
from hashlib import sha256
import json
from urllib.parse import quote

from . import CoreError

MANUFACTURER = 'INDECO by Nexans'
METHOD_ID = 'manufacturer.lv_reference'
METHOD_VERSION = '1.0.0'
FAMILY = 'RETFLEX N2XY 0.6/1 kV'
LIMITATIONS = (
    '仅返回指定厂家、订货号和发布条件的目录原值；不是我们独立求解，也不是实测报告。',
    '不能跨厂家、跨规格、跨敷设复制；不按温度、埋深或土壤热阻率换算。',
    '不适用于桥架分组、共管多根、受晒或外部热源，也不覆盖保护芯载流或中性线谐波。',
)
# Each exact SKU is tied to its live product page, not an older general catalogue
# from the same vendor that quotes different currents and lacks comparable conditions.
_ROWS = {
    'P00020691-8': (70, 70, 246, 188, 167),
    'P00023712-2': (95, 70, 298, 226, 197),
    'P00012854-5': (120, 120, 346, 257, 223),
    'P00012410-8': (240, 120, 538, 375, 324),
}

_INSTALLATIONS = {
    'air': ('空气中单根', 30, 'Perm current rating in air 30°C'),
    'direct_burial': ('单根直埋', 20, 'Permissible current rating buried 20°C'),
    'buried_duct': ('单根地下穿管', 20, 'Perm. Current in duct 20°C'),
}


def _conditions(installation):
    result = {
        'installation': installation, 'ambient_c': _INSTALLATIONS[installation][1],
        'max_conductor_temperature_c': 90, 'loaded_conductors': 3, 'circuit_count': 1,
    }
    # The datasheet states "up to 0.7 m". Keep just its stated boundary as a
    # supported reference; do not extrapolate to another chosen depth.
    if installation != 'air':
        result.update(depth_m=0.7, soil_thermal_resistivity_k_m_w=2.5)
    return result


def _product(part_number):
    loaded, protective, *_ = _ROWS[part_number]
    category = ('Minería/Cables-para-infraestructura-en-baja-tensión'
                if part_number == 'P00020691-8' else 'Construcción/Estándares-bajo-1-kV')
    return {
        'product_id': part_number,
        'manufacturer_part_number': part_number,
        'manufacturer': MANUFACTURER,
        'designation': f'{FAMILY} 3×{loaded}+1×{protective} mm²',
        'voltage_u0_v': 600, 'voltage_u_v': 1000,
        'loaded_area_mm2': loaded, 'protective_area_mm2': protective,
        'catalogue_url': ('https://www.nexans.pe/en/products/' + quote(category)
                          + f'/RETFLEX-N231526/product~{part_number}~.html'),
    }


def products():
    return [
        dict(_product(part_number), configurations=[
            {'label': label, 'conditions': _conditions(installation)}
            for installation, (label, *_rest) in _INSTALLATIONS.items()
        ])
        for part_number in _ROWS
    ]


def rating(product_id=None, conditions=None):
    if not isinstance(product_id, str) or product_id not in _ROWS:
        raise CoreError('LV_REFERENCE_PRODUCT', '请选择目录中的确切厂家订货号，不支持用等截面型号代替。', '/product_id')
    if not isinstance(conditions, dict):
        raise CoreError('LV_REFERENCE_CONDITIONS', '必须提供完整的单根目录工况。', '/conditions')
    installation = conditions.get('installation')
    if not isinstance(installation, str) or installation not in _INSTALLATIONS:
        raise CoreError('LV_REFERENCE_INSTALLATION', '目录仅提供空气中、直埋和地下穿管；不能代替桥架或其他工况。', '/conditions/installation')
    expected = _conditions(installation)
    for field, value in expected.items():
        actual = conditions.get(field)
        if field == 'installation':
            continue
        if type(actual) not in (int, float) or actual != value:
            raise CoreError('LV_REFERENCE_CONDITIONS', f'仅支持厂家发布的参考条件：{field} = {value}；不换算、不插值。', f'/conditions/{field}')
    if set(conditions) != set(expected):
        raise CoreError('LV_REFERENCE_CONDITIONS', '存在厂家目录未声明或不适用于该敷设方式的参数。', '/conditions')
    product = _product(product_id)
    label, _, catalogue_field = _INSTALLATIONS[installation]
    current = _ROWS[product_id][2 + tuple(_INSTALLATIONS).index(installation)]
    source = {
        'kind': 'manufacturer_catalogue', 'url': product['catalogue_url'],
        'supplier': MANUFACTURER, 'part_number': product_id, 'field': catalogue_field,
        'conditions_section': 'Calculation of Current Condition: Copper Conductor Multi-core L.V.; 90°C',
        'standard_as_cited_by_manufacturer': 'IEC 60364-5-52:2009',
    }
    receipt = {
        'method_id': METHOD_ID,
        'method_title': '低压载流量 · 厂家目录原值',
        'method_version': METHOD_VERSION,
        'evidence_grade': 'manufacturer_reference',
        'product': product, 'installation_label': label,
        'conditions': expected, 'ampacity_a': current,
        'source': source, 'limitations': list(LIMITATIONS),
    }
    receipt['record_sha256'] = sha256(json.dumps(
        receipt, ensure_ascii=False, sort_keys=True, separators=(',', ':')
    ).encode('utf-8')).hexdigest()
    return receipt
