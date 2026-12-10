"""Portable calculation delivery formats from an immutable Studio run; never solve again."""

import base64
import csv
import io
import json
import math
import re

from openpyxl import Workbook
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from . import CoreError
from . import specification
from .calculation_figures import figures, number

FORMATS = {'pdf', 'csv', 'xlsx'}
COLUMNS = ['部分', '对象', '项目', '数值或说明', '单位', '状态或来源']
INVALID_XML = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]')
FORMULA = re.compile(r"^\s*[=+@\-＝＋＠－]|^[\t\r\n]")
SCOPE = ('仅重现保存记录；不重新计算。本文件为结果与追溯摘要，'
         '详细过程见 HTML 计算书及原始记录。不替代工程审批或厂家额定值。')
KIND = {'rating': '稳态载流量', 'sweep': '工况扫描', 'selection': '截面选型'}
STATES = {'succeeded': '成功', 'failed': '失败', 'not_applicable': '不适用'}


def _value(value):
    if value is None:
        return '未输出'
    if isinstance(value, bool):
        return '是' if value else '否'
    if isinstance(value, (int, float)):
        return value if math.isfinite(value) else '未输出'
    result = INVALID_XML.sub('\ufffd', str(value))
    return (result[:1800] + '…（见原始记录）') if len(result) > 1800 else result


def _issue(data):
    return (data or {}).get('message', '')


def _rows(run):
    rows = []

    def add(group, target, key, value, unit='', context=''):
        rows.append([_value(x) for x in (group, target, key, value, unit, context)])

    def measured(group, target, obj, definitions):
        for key, label, unit in definitions:
            add(group, target, label, obj.get(key), unit)

    add('说明', '', '适用范围', SCOPE)
    for key, label in [('id', '运行标识'), ('sequence', '运行序号'), ('created', '保存时间 (UTC)'),
                       ('core_run_id', '核心运行标识'), ('plugin_id', '插件'),
                       ('plugin_version', '插件版本'), ('capability', '能力'),
                       ('method_version', '方法版本'), ('manifest_sha256', '清单 SHA-256'),
                       ('request_sha256', '请求 SHA-256'), ('inputs_sha256', '输入 SHA-256')]:
        add('追溯', '', label, run.get(key))
    add('追溯', '', '工程标识', run['project']['id'])
    add('追溯', '', '工程名称', run['project']['name'])
    add('追溯', '', '运行类别', KIND[run['kind']])
    add('追溯', '', '保存状态', STATES.get(run['status'], run['status']))
    inp = run['inputs']
    cable, install, cond = inp['cable'], inp['installation'], inp['conditions']
    measured('输入', '型号', cable, [('name', '型号', ''), ('version', '版本', ''), ('source', '数据出处', ''),
                                 ('content_sha256', '型号 SHA-256', '')])
    measured('输入', '敷设', install, [('layout', '敷设布局标识', ''), ('depth_m', '中心埋深', 'm'),
                                  ('bonding', '接地方式标识', '')])
    measured('输入', '工况', cond, [('ambient_temperature_c', '环境（地表）温度', '°C'),
                                ('soil_thermal_resistivity', '土壤热阻率', 'K·m/W'), ('frequency_hz', '工频', 'Hz'),
                                ('system_voltage_v', '系统线电压', 'V')])
    for i, current in enumerate(cond.get('currents_a', []), 1):
        add('输入', '保存负荷', f'电流 {i}', current, 'A')
    summary = run.get('summary') or {}
    if run['status'] != 'succeeded':
        add('结果', '', '状态', '本次未成功，没有有效额定结果', context=_issue(summary.get('error')))
    elif run['kind'] == 'rating':
        amp = summary.get('ampacity') or {}
        add('结果', '整体', '允许电流', amp.get('value_a'), 'A', amp.get('basis_name', ''))
        add('结果', '整体', '额定含义', amp.get('meaning', '未声明'))
        for c in summary.get('circuits') or []:
            group = c.get('label', c['id'])
            add('额定', group, '回路条件上限', c.get('ampacity_a'), 'A',
                _issue(c.get('error')) or '其余回路负荷固定；各行上限不可同时采用')
            add('额定', group, '限制电缆', c.get('limiting_cable'))
        for source, label in [('operating', '保存负荷'), ('rated', '额定工况')]:
            state = summary.get(source) or {}
            if state.get('error'):
                add('结果', label, '热态未输出', _issue(state['error']))
            for c in state.get('cables') or []:
                target = c['id']
                measured(label, target, c, [('current_a', '电流', 'A'), ('conductor_c', '导体温度', '°C'),
                                            ('limit_c', '导体温限', '°C'), ('margin_k', '温度余量', 'K'),
                                            ('sheath_c', '护套温度', '°C'), ('surface_c', '外表面温度', '°C'),
                                            ('ac_resistance_ohm_m', '交流电阻', 'Ω/m')])
                for key, loss in (c.get('losses_w_m') or {}).items():
                    add(label, target, '损耗 · ' + key, loss, 'W/m')
                for key, resistance in (c.get('thermal_k_m_w') or {}).items():
                    add(label, target, '热阻 · ' + key, resistance, 'K·m/W')
    elif run['kind'] == 'sweep':
        sweep = run['sweep']
        for p in sweep['points']:
            add('扫描点', p['case_id'], sweep['label'], p['value'], sweep['unit'])
            add('扫描点', p['case_id'], '允许电流', p.get('ampacity_a'), 'A', _issue(p.get('error')))
            add('扫描点', p['case_id'], '保存负荷最热导体', p.get('hottest_conductor_c'), '°C',
                _issue(p.get('operating_error')))
    elif run['kind'] == 'selection':
        selection = run['selection']
        add('选型', '', '目标电流', selection['target_current_a'], 'A')
        add('选型', '', '选定型号', selection.get('chosen'), context=selection['rule'])
        for p in selection['candidates']:
            measured('候选', p['name'], p, [('area_mm2', '截面', 'mm²'), ('ampacity_a', '允许电流', 'A'),
                                          ('margin_a', '余量', 'A'), ('conductor_at_target_c', '目标电流下导体温度', '°C'),
                                          ('meets_target', '满足目标', '')])
            if p.get('error') or p.get('at_target_error'):
                add('候选', p['name'], '说明', _issue(p.get('error') or p.get('at_target_error')))
    for warning in summary.get('warnings') or []:
        add('提示', '', warning['code'], warning['message'])
    card = run.get('method_card') or {}
    for key, name in [('standards', '标准依据'), ('assumptions', '假设'), ('scope', '限制')]:
        for line in card.get(key) or []:
            add('方法', '', name, line)
    if len(rows) > 3000:
        raise CoreError('REPORT_EXPORT_TOO_LARGE', '运行记录数据过多，请下载原始记录或缩小选择。')
    return rows


def _csv(rows):
    output = io.StringIO(newline='')
    writer = csv.writer(output)
    # CSV has no native text type; quote formula-like text even when opened as a spreadsheet.
    writer.writerow(COLUMNS)
    writer.writerows([("'" + value if isinstance(value, str) and FORMULA.search(value) else value) for value in row]
                     for row in rows)
    return output.getvalue().encode('utf-8-sig')


def _xlsx(rows):
    output = io.BytesIO()
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = '计算与追溯'
    sheet.freeze_panes = 'D2'
    for i, row in enumerate([COLUMNS, *rows], 1):
        for j, value in enumerate(row, 1):
            cell = sheet.cell(i, j, value)
            if isinstance(value, str):
                cell.data_type = 's'  # never allow user-controlled model names to become formulas
    for column, size in zip('ABCDEF', [14, 26, 25, 72, 10, 49]):
        sheet.column_dimensions[column].width = size
    sheet.auto_filter.ref = sheet.dimensions
    workbook.save(output)
    return output.getvalue()


def _pdf(run, rows, metadata):
    """Render an auditable draft from the saved snapshot, not today's library or project."""
    if not all(isinstance(run.get(key), str) and re.fullmatch(r'[a-f0-9]{64}', run[key])
               for key in ('inputs_sha256', 'request_sha256', 'manifest_sha256')):
        raise CoreError('REPORT_TRACE_UNAVAILABLE', '保存记录缺少可核对的追溯摘要，不能生成工程计算书草案。')
    if run['status'] == 'succeeded' and (
        run['kind'] == 'rating' and not (run.get('summary') or {}).get('ampacity')
        or run['kind'] == 'sweep' and not run.get('sweep')
        or run['kind'] == 'selection' and not run.get('selection')
    ):
        raise CoreError('REPORT_RESULT_UNAVAILABLE', '保存记录缺少对应结果，不能生成工程计算书草案。')
    supplied = metadata or {}
    if not isinstance(supplied, dict) or any(k not in ('organization', 'document_number', 'revision')
                                            or not isinstance(v, str) or len(v) > 120 for k, v in supplied.items()):
        raise CoreError('REPORT_METADATA_INVALID', '计算书附注仅接受单位、文件编号和版次，每项最多 120 字符。')

    story = []
    def fmt(value, style='StudioBody'):
        return specification.text(str(value).replace('K·m/W', 'K m/W').replace(' · ', ' / '), style)

    def title(value):
        story.append(fmt(value, 'StudioHeading'))

    def note(value):
        story.append(fmt(value, 'StudioNote'))

    def grid(headers, values, weights):
        if not values:
            note('保存记录未提供此项。')
            return
        def shown(item):
            value = _value(item)
            return f'{value:.9g}' if isinstance(value, float) else value.replace('K·m/W', 'K m/W').replace(' · ', ' / ') if isinstance(value, str) else value
        values = [[shown(item) for item in row] for row in values]
        rendered = specification.table(headers, values, weights)
        rendered.splitInRow = 1
        story.extend([rendered, Spacer(1, 8)])

    def fields(values):
        grid(['项目', '保存值或说明'], values, [1, 3])

    def groups(*names):
        grid(COLUMNS, [row for row in rows if row[0] in names], [11, 17, 20, 29, 8, 20])

    inputs = run['inputs']
    cable = inputs['cable']
    installation = inputs['installation']
    document = run.get('document') or {}
    method = run.get('method_card') or {}
    summary = run.get('summary') or {}
    conclusion = summary.get('ampacity') or {}
    def styled(value, size, leading, color, before=0, after=0):
        para = fmt(value)
        style = ParagraphStyle('CalculationEmphasis', parent=para.style, fontSize=size,
                               leading=leading, textColor=colors.HexColor(color),
                               spaceBefore=before, spaceAfter=after)
        return Paragraph(para.text, style)

    story.append(styled('CableSimPro  /  技术报告', 9, 14, '#0064BC', after=7))
    story.append(styled('载流量工程计算书草案', 23, 31, '#172C40', after=4))
    story.append(styled(run['project']['name'], 13, 19, '#263D52', after=5))
    note('未审核、未签发。仅重述保存记录，不证明工程审批、合规认证或厂家额定值。')
    story.append(Spacer(1, 3))

    inputs_current = inputs['conditions'].get('currents_a') or []
    operating = (summary.get('operating') or {}).get('cables') or []
    hot = max((c for c in operating if number(c.get('conductor_c')) and number(c.get('limit_c'))),
              key=lambda c: c['conductor_c'], default=None)
    multi = len(summary.get('circuits') or []) > 1
    if run['status'] == 'succeeded' and run['kind'] == 'rating' and number(conclusion.get('value_a')):
        result_title = '保存口径 / ' + (conclusion.get('basis_name') or '允许电流')
        result_value = f"{conclusion['value_a']:.1f} A"
        result_detail = ('多回路，见逐回路条件上限。' if multi else '保存负荷：' +
                         (' / '.join(f'{val:.6g} A' for val in inputs_current) or '未输出'))
    else:
        result_title = '本次保存结论'
        result_value = STATES.get(run['status'], run['status'])
        result_detail = _issue(summary.get('error')) or run.get('headline') or run.get('title')
    viewport = ('保存负荷下最高导体温度',
                f"{hot['conductor_c']:.1f} °C" if hot else '未输出',
                f"对应温限：{hot['limit_c']:.1f} °C" if hot else '无已保存的可配对热态结果')
    kpis = []
    for head, value, detail in [(result_title, result_value, result_detail), viewport]:
        kpis.append([styled(head, 9, 14, '#335372'), styled(value, 21, 27, '#0B4E88'),
                     styled(detail, 8, 12, '#415770')])
    band = Table([kpis], colWidths=[(specification.WIDTH - 12) / 2] * 2, hAlign='LEFT')
    band.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), colors.HexColor('#F3F7FB')),
        ('BOX', (0, 0), (-1, -1), .5, colors.HexColor('#C4D4E3')),
        ('LINEBEFORE', (1, 0), (1, 0), .5, colors.HexColor('#C4D4E3')),
        ('LEFTPADDING', (0, 0), (-1, -1), 10), ('TOPPADDING', (0, 0), (-1, -1), 7),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 7), ('VALIGN', (0, 0), (-1, -1), 'TOP')]))
    story.extend([band, Spacer(1, 10)])

    cond = inputs['conditions']
    sec = (document.get('sections') or [{}])[0]
    def with_unit(value, unit):
        return f'{value:.6g} {unit}' if number(value) else None

    title('1 · 结论与适用范围')
    grid(['保存项目', '值 / 说明', '保存项目', '值 / 说明'], [
        ('型号', cable.get('name'), '敷设', sec.get('label') or installation.get('layout')),
        ('中心埋深', with_unit(installation.get('depth_m'), 'm'), '地表温度', with_unit(cond.get('ambient_temperature_c'), '°C')),
        ('土壤热阻率', with_unit(cond.get('soil_thermal_resistivity'), 'K·m/W'), '工频', with_unit(cond.get('frequency_hz'), 'Hz')),
        ('计算类型', KIND[run['kind']], '方法', method.get('method') or inputs['method'].get('method')),
        ('保存运行', f"#{run['sequence']} · {run['id']}", '保存时间 (UTC)', run['created']),
    ], [20, 31, 19, 30])
    if conclusion.get('meaning'):
        note('口径：' + conclusion['meaning'])
    if conclusion.get('limiting_cable'):
        note('限制电缆：' + conclusion['limiting_cable'])
    note('数据属性：' + ('结构与物性含演示假设，不是厂商产品保证值。' if cable.get('state') == 'demo'
                       else '以记录的数据来源为准，不代表厂家额定值。'))
    tags = [('编制单位', 'organization'), ('文件编号', 'document_number'), ('版次', 'revision')]
    if any(supplied.get(key, '').strip() for _, key in tags):
        fields([(f'{label}（填写项）', supplied.get(key, '').strip() or '未填写') for label, key in tags])
    verification_level = (method.get('validation') or {}).get('level')
    if verification_level:
        note('记录的验证依据级别：' + verification_level)
    prepared = list(figures(run))
    if prepared:
        title('结果图 / 保存输入及输出')
        index = 0
        for label, chart, caption in prepared:
            if chart is None:
                note(caption)
            else:
                index += 1
                story.append(KeepTogether([styled(f'图 {index}  {label}', 9, 13, '#0B4E88', before=4, after=3),
                                           chart, Spacer(1, 3), fmt(caption, 'StudioNote'), Spacer(1, 5)]))
    title('结果的适用边界')
    for label, key in [('适用范围', 'scope'), ('计算假设', 'assumptions'), ('引用标准', 'standards')]:
        for item in method.get(key, []):
            note(f'{label}：{item}')
    for case in (method.get('validation') or {}).get('this_configuration', []):
        note(f'当前工况的记录验证依据：{case}')
    if not method:
        note('该保存记录不包含方法卡；无法据此证明方法适用性。')

    title('2 · 型号、结构与工况')
    groups('输入')
    cable_type = cable.get('payload', {}).get('cable_type') or {}
    materials = {m['id']: m.get('label', m['id']) for m in cable.get('payload', {}).get('materials', [])}
    role_names = {'conductor_screen': '导体屏蔽', 'insulation': '绝缘', 'insulation_screen': '绝缘屏蔽',
                  'metallic_sheath': '金属护套', 'oversheath': '外护套', 'armour': '铠装'}
    layers = []

    def add_layers(location, values):
        for layer in values:
            def mm(key):
                value = layer.get(key)
                return f'{value * 1000:.6g}' if isinstance(value, (float, int)) else '—'
            layers.append([location, role_names.get(layer['role'], layer['role']), materials.get(layer['material'], layer['material']),
                          mm('thickness'), layer.get('form') or '—', mm('corrugation_depth'), mm('corrugation_pitch')])

    conductors = []
    for i, core in enumerate(cable_type.get('cores', []), 1):
        label = f"芯 {i} · {core.get('id', '')}"
        conductor = core.get('conductor') or {}
        def converted(key, factor):
            value = conductor.get(key)
            return f'{value * factor:.6g}' if isinstance(value, (int, float)) else '—'
        conductors.append([label, materials.get(conductor.get('material'), conductor.get('material')), conductor.get('form'),
                           converted('nominal_area', 1e6), converted('diameter', 1000), converted('r20', 1000)])
        add_layers(label, core.get('layers', []))
    add_layers('公共层', cable_type.get('common_layers', []))
    grid(['位置', '材料', '构造', '截面 mm²', '直径 mm', 'R20 Ω/km'], conductors, [21, 20, 18, 15, 14, 15])
    grid(['位置', '结构层', '材料', '厚度 mm', '形式', '波深 mm', '节距 mm'], layers, [16, 18, 19, 11, 12, 11, 11])
    note('结构层值仅复述保存声明，不表示新的测量或制造截面。')
    duct = installation.get('duct') or {}
    fill = installation.get('backfill') or {}
    fields([('中心距 (m)', installation.get('spacing_m')), ('管内径 (m)', duct.get('inner_diameter_m')),
            ('管外径 (m)', duct.get('outer_diameter_m')), ('管材热阻率 (K·m/W)', duct.get('thermal_resistivity')),
            ('回填宽度 (m)', fill.get('width')), ('回填高度 (m)', fill.get('height')),
            ('回填热阻率 (K·m/W)', fill.get('thermal_resistivity'))])
    placements = [[sec.get('label'), p.get('cable'), p.get('x'), p.get('z'), p.get('enclosure') or '—']
                  for sec in document.get('sections', []) for p in sec.get('placements', [])]
    grid(['保存计算截面', '电缆', 'x (m)', 'z (m)', '所属管道'], placements, [23, 25, 12, 12, 20])

    title('3 · 求解方法与输入参数')
    fields([('方法', method.get('method') or inputs['method'].get('method')), ('方法族', method.get('family')),
            ('插件', f"{run['plugin_id']} · {run['plugin_version']}"), ('方法版本', run['method_version']),
            ('能力标识', run['capability'])])
    parameter_rows = []
    known = {'ks': '集肤效应系数 ks', 'kp': '邻近效应系数 kp', 'eddy': '护套涡流', 't4_form': '外部热阻公式',
             'reference_basis': '计算依据', 'rating_mode': '额定口径', 'solver': '求解器设置'}
    for source, values in [('保存输入覆盖项', inputs['method'].get('parameters') or {}),
                           ('保存解析后值', run.get('parameters') or {})]:
        for key, value in sorted(values.items()):
            parameter_rows.append([source, known.get(key, key), json.dumps(value, ensure_ascii=False, sort_keys=True)
                                   if not isinstance(value, (str, float, int)) else value])
    grid(['来源', '参数', '保存值'], parameter_rows, [26, 28, 46])

    title('4 · 保存结果与核对')
    groups('结果', '额定', '扫描点', '选型', '候选')
    for key, name in [('operating', '保存负荷'), ('rated', '额定工况')]:
        states = (summary.get(key) or {}).get('cables', [])
        if not states:
            continue
        title(name)
        grid(['电缆', '电流 A', '导体 °C', '温限 °C', '余量 K', '护套 °C', '表面 °C'],
             [[state['id'], *(state.get(k) for k in ('current_a', 'conductor_c', 'limit_c', 'margin_k', 'sheath_c', 'surface_c'))]
               for state in states], [22, 13, 13, 13, 13, 13, 13])
        grid(['电缆', '导体 W/m', '护套 W/m', '铠装 W/m', '介损 W/m', '合计 W/m', '交流电阻 Ω/m'],
             [[state['id'], *((state.get('losses_w_m') or {}).get(k) for k in ('conductor','sheath','armour','dielectric','total')),
               state.get('ac_resistance_ohm_m')] for state in states], [22, 13, 13, 13, 13, 13, 14])
        note('以下热阻的单位为 K m/W：')
        grid(['电缆', 'T1', 'T2', 'T3', 'T4 管内空气', 'T4 管壁', 'T4 原土'],
             [[state['id'], *((state.get('thermal_k_m_w') or {}).get(k)
                             for k in ('t1','t2','t3','t4_air','t4_wall','t4_soil'))] for state in states],
             [22, 11, 11, 11, 19, 14, 14])
        detailed = []
        for state in states:
            for field, label, unit in [('armour_c', '铠装温度', '°C'), ('duct_inner_c', '管内壁温度', '°C'),
                                       ('duct_outer_c', '管外壁温度', '°C'), ('mutual_rise_k', '互热温升', 'K'),
                                       ('external_rise_k', '外部温升', 'K'), ('lambda1', '护套损耗因数 λ1', '1'),
                                       ('lambda2', '铠装损耗因数 λ2', '1'), ('capacitance_f_m', '电容', 'F/m')]:
                if state.get(field) is not None:
                    detailed.append([state['id'], label, state[field], unit])
        if detailed:
            note(name + ' · 补充结果')
            grid(['电缆', '物理量', '保存值', '单位'], detailed, [27, 29, 26, 18])
    check = summary.get('verification') or {}
    if check:
        note(f"记录内的结果核对：{check.get('basis', '未声明依据')}；"
             + ('通过记录的核对项（不等于签发）' if check.get('passed') else '未通过记录的核对项'))
        grid(['对象', '项目', '计算值', '参考值', '差值', '容差', '单位', '状态'],
             [[item.get('entity'), item.get('item'), item.get('computed'), item.get('reference'), item.get('difference'),
               item.get('tolerance'), item.get('unit'), '通过' if item.get('passed') else '未通过'] for item in check.get('rows', [])],
             [13, 20, 14, 14, 12, 12, 10, 8])
    warnings = [row for row in rows if row[0] == '提示']
    if warnings:
        note('保存运行提示')
        grid(['代码', '内容'], [[row[2], row[3]] for row in warnings], [1, 4])
    for case in (run.get('result') or {}).get('cases', []):
        for warning in (case.get('warnings') or []):
            note(f"工况 {case.get('case_id', '未记录')} · {warning.get('message', '') if isinstance(warning, dict) else warning}")

    title('5 · 追溯与文件边界')
    groups('追溯')
    trace = [[case.get('case_id'), case.get('status'), artifact, digest]
             for case in (run.get('result') or {}).get('cases', [])
             for artifact, digest in (case.get('artifact_digests') or {}).items()]
    if trace:
        grid(['工况', '状态', '工件类型', '保存工件 SHA-256'], trace, [18, 12, 22, 48])
    note('未复写未保存的参数或校核数据；需要完整输入、计算过程和工件时，请连同追溯 ZIP 的原始运行记录审阅。')

    title('6 · 签核（均为留白）')
    grid(['编制', '校核', '审核', '日期'], [['________________'] * 4], [1, 1, 1, 1])
    note('签核栏仅供线下人工填写。本文件未签字、未盖章、未审批。')
    output = io.BytesIO()
    pdf = SimpleDocTemplate(output, pagesize=A4, leftMargin=42, rightMargin=42, topMargin=44, bottomMargin=44,
                            title='CableSimPro 载流量工程计算书草案')

    def page(canvas, document):
        canvas.setFont(specification.FONT, 8)
        canvas.setFillColor(colors.HexColor('#335372'))
        canvas.setStrokeColor(colors.HexColor('#CAD8E4'))
        canvas.line(42, 34, A4[0] - 42, 34)
        canvas.drawString(42, 24, 'CableSimPro / 工程计算书草案 / 未签发')
        canvas.drawRightString(A4[0] - 42, 24, f"{run['id']}   /   {document.page}")

    pdf.build(story, onFirstPage=page, onLaterPages=page)
    return output.getvalue()


def render(record, formats, metadata=None):
    if (not isinstance(record, dict) or record.get('schema') != 'cablesim.studio.run/1' or record.get('kind') not in KIND
            or not isinstance(formats, list) or not formats or len(formats) > 3
            or any(not isinstance(fmt, str) or fmt not in FORMATS for fmt in formats)):
        raise CoreError('REPORT_EXPORT_INVALID', '无法识别此保存记录或导出格式。')
    try:
        rows = _rows(record)
        exporters = {'csv': _csv, 'xlsx': _xlsx, 'pdf': lambda data: _pdf(record, data, metadata)}
        return {fmt: base64.b64encode(exporters[fmt](rows)).decode('ascii') for fmt in formats}
    except (KeyError, TypeError, AttributeError, ValueError) as error:
        raise CoreError('REPORT_EXPORT_INVALID', '保存记录缺少所需输入、结果或追溯字段，不生成不完整交付物。') from error
