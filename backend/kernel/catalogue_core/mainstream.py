"""Strict draft imports from the repository's archived public MV structure tables.

Stable provenance does not mean factory approval. A builder refusal is a diagnostic,
never a model entry; the Studio host imports the successful structures as drafts.
"""
from copy import deepcopy
from functools import lru_cache

from . import catalogue, structure

_CATALOGUE = 'people_mv_xlpe'
_AL_LIMITATION = ('该铝芯目录结构未提供铜屏蔽纵向 20 °C 电阻 R₂₀，现有载流量方法不能据此计算。'
                  '仅作结构草稿；补全依据后另建修订。目录也未给出铜带绕包带宽；缺项时 CAD 不生成替代实体。')
_YJV22_50_LIMITATION = ('该目录草稿的填充与内衬厚度 / 芯外径超过现有 IEC 稳态方法图 6 的上限 0.15。'
                         '仅作结构草稿；不调改目录规格来通过求解。')
_FAMILIES = (
    ('three-core', 'YJV'),
    ('three-core', 'YJLV'),
    ('three-core-steel-tape', 'YJV22'),
    ('three-core-steel-tape', 'YJLV22'),
)


def _basis(table, model, values):
    names = {name: (unit, label) for name, unit, label in table['columns']}
    location = f"人民电缆集团《People-MV.pdf》，{table['title'].split(' 单芯')[0].split(' 三芯')[0]}，{model} 3×{values['area']:g}"
    output = {}
    for key in values:
        # The printed sheet gives each construction its own approximate-weight column.
        column = f'weight:{model}' if key == 'weight' else key
        unit, field = names[column]
        output[key] = f'{location}，{field}（{unit}）'
    return output


@lru_cache(maxsize=1)
def _build_drafts():
    data = catalogue.tables(_CATALOGUE)
    by_table = {table['id']: table for table in data['tables']}
    bundles = []
    for table_id, model in _FAMILIES:
        declaration, original = catalogue.table_series(data, table_id, model)
        table = by_table[table_id]
        key = f'people-mv-8k7-15-{model.lower()}-3c'
        # Keep manufacturer attribution separate from software-created model declarations.
        # The legacy standards named in the PDF are not claims about the resulting draft.
        declaration['standards'] = []
        source = declaration['source']
        source['location'] += (
            f'；本系列只取 {model} 3×25～3×400 对应结构和近似重量列。目录注：导体外径仅供参考。'
            '未列尺寸与计算参数按系列假设单列；不代表厂家确认或标准符合。'
        )
        if model.endswith('22'):
            declaration['common_basis']['armour_tape_width'] = (
                '目录未列；沿用此资料的结构导入假设 50 mm，不作为钢带制造尺寸。'
            )
        built = structure.build(declaration, original, [_basis(table, model, row) for row in original])
        included = []
        excluded = []
        for row in built['rows']:
            if not row['ok']:
                excluded.append({'area_mm2': original[row['row']]['area'], 'error': row['error']})
                continue
            row['entry']['id'] = f"{key}.3x{row['area_mm2']:g}"
            row['entry']['version'] = '1'
            if model.startswith('YJLV'):
                limitation = {
                    'code': 'CATALOGUE_SCREEN_R20_REQUIRED',
                    'path': '/cores/layers/metallic_screen/longitudinal_r20',
                    'message': _AL_LIMITATION,
                }
                row['warnings'].append(limitation)
                row['entry']['source'] += '。' + limitation['message']
            elif model == 'YJV22' and row['area_mm2'] == 50:
                # Observed from the sealed solver at 75 A in the single-circuit direct-burial smoke;
                # never run the solver during catalogue import or rewrite this published row to pass it.
                row['cad_only_reason'] = _YJV22_50_LIMITATION
                row['warnings'].append({
                    'code': 'SL_FILLER_GEOMETRY_RANGE', 'path': '/cable_types/0/common_layers',
                    'message': _YJV22_50_LIMITATION,
                })
                row['entry']['source'] += '。' + _YJV22_50_LIMITATION
            included.append(row)
        declaration['source']['location'] += (
            f'；保留 {len(included)} 个通过结构推导的草稿，排除 {len(excluded)} 个失败规格。'
        )
        bundle = {'key': key, 'series': declaration, 'rows': included, 'excluded': excluded}
        if model.startswith('YJLV'):
            bundle['cad_only_reason'] = _AL_LIMITATION
        bundles.append(bundle)
    return bundles


def drafts():
    return deepcopy(_build_drafts())
