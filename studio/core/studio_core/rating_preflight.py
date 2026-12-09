"""Read-only checks on exactly the case the Studio steady-rating solver receives."""
from . import CoreError, methods, runner, study

_METHOD = 'iec60287.steady'
_BOUNDARY = '预检只确认当前保存输入通过方法准备阶段；未求解载流量、温度或余量，不构成工程验收。'


def _row(label, status, detail, path=None):
    return {'label': label, 'status': status, 'detail': detail, **({'path': path} if path else {})}


def _issue(label, error):
    code = error['code']
    # Infrastructure traces may include machine paths; they do not tell the engineer how to fill an engineering input.
    message = '无法完成方法检查，请检查本机方法安装后重试。' if code in {
        'PLUGIN_CRASHED', 'PROCESS_LAUNCH_FAILED', 'OUTPUT_CONTRACT_VIOLATION',
    } else error['message']
    return _row(label, 'blocked', f'{message}（{code}）', error.get('path'))


def preflight(scene, method_id):
    # Studio's fixed engineering project action calls study.rate (steady-rating). Other catalogue tools use other inputs.
    if method_id != _METHOD:
        return {
            'status': 'blocked', 'method': {'id': method_id, 'name': '未绑定到工程校核的计算方法'},
            'checks': [_row('方法入口', 'blocked', '此工程的校核入口只支持 IEC 60287 稳态载流量。', '/method/method')],
            'constraints': [_BOUNDARY],
        }
    catalog = next(method for method in methods.METHODS if method['id'] == method_id)
    method = {'id': catalog['id'], 'name': catalog['title']}
    checks = []
    constraints = [_BOUNDARY]
    manifest_sha256 = None
    try:
        spec = runner.capability(methods.IEC, methods.STEADY)
        method['version'] = spec['method_version']
        constraints.extend(spec['limitations'])
        preview = study.preview(scene)
        tier = preview['tier']
        method['tier'] = tier['label']
        checks.append(_row('工程输入', 'pass', f"{preview['layout_label']}，{preview['circuit_count']} 回路；结构、敷设和工况已组成方法文档。"))
    except CoreError as error:
        checks.append(_issue('工程输入或方法', error.as_dict()))
        return {'status': 'blocked', 'method': method, 'checks': checks, 'constraints': constraints}
    try:
        check = runner.run(methods.IEC, methods.STEADY, [
            {'case_id': 'main', 'input': preview['document'], 'parameters': preview['parameters']},
        ], phase='check')
        manifest_sha256 = check['manifest_sha256']
        method['version'] = check['method_version']
        checks.append(_row('方法封签', 'pass', f"插件 {check['plugin_version']} · 方法 {check['method_version']}，执行前封签已校验。"))
        outcome = check['cases'][0]
        if outcome['status'] == 'succeeded':
            checks.append(_row('方法适用性', 'pass', '原方法准备阶段通过。没有调用稳态求解或保存运行。'))
        else:
            checks.append(_issue('方法适用性', outcome['error']))
    except CoreError as error:
        checks.append(_issue('方法检查', error.as_dict()))

    cable = scene['cable']
    source_state = cable.get('state')
    source_review = cable.get('review')
    reviewed = source_state == 'factory' and source_review in ('reviewed', 'published')
    source = {'demo': '演示型号', 'public': '公开资料', 'factory': '厂方资料'}.get(source_state, '未归类来源')
    checks.append(_row('型号来源', 'pass' if reviewed else 'note',
                       f'{source}。' + ('型号已在库内审阅；这不是本工况的工程批准。' if reviewed else '需人工核实尺寸、材料与适用条件。')))
    if cable.get('reference_model'):
        checks.append(_row('参考样件', 'note', '含独立声明的构造或材料假定。仅用于方法试算，不能作为厂家额定值或签发依据。'))
    if tier['tier'] != 'deliverable':
        checks.append(_row('方法证据', 'note', tier['meaning']))
    constraints.extend(tier['basis'])
    blocked = any(check['status'] == 'blocked' for check in checks)
    status = 'blocked' if blocked else 'limited' if not reviewed or tier['tier'] != 'deliverable' else 'ready'
    return {'status': status, 'method': method, 'checks': checks, 'constraints': constraints,
            **({'manifest_sha256': manifest_sha256} if manifest_sha256 else {})}
