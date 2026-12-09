"""Studio bridge for the IEC 60853 supplied-response periodic load workflow.

The operation deliberately accepts only a fully sourced response curve and a
complete periodic load cycle. It does not synthesize cable thermal parameters.
"""
from . import CoreError, methods, runner


def run(input):
    if not isinstance(input, dict) or input.get('schema_version') != 'cablesim.iec60853-periodic/1':
        raise CoreError('PERIODIC_INPUT_SCHEMA', '周期响应必须使用 cablesim.iec60853-periodic/1 输入契约。', '/input/schema_version')
    run_record = runner.run(methods.IEC, 'iec60853-periodic', [
        {'case_id': 'periodic', 'input': input, 'parameters': {}},
    ])
    case = run_record['cases'][0]
    if case.get('status') != 'succeeded':
        error = case.get('error') or {}
        raise CoreError(error.get('code', 'PERIODIC_RATING_FAILED'),
                        error.get('message', '周期响应计算失败；未保存结果。'),
                        error.get('path') or '/input')
    result = case.get('artifacts', {}).get('x-cablesim.iec60853-periodic')
    if not isinstance(result, dict) or not isinstance(result.get('peak_temperature_rise_k'), (int, float)):
        raise CoreError('PERIODIC_ARTIFACT_MISSING', '插件未返回有效的周期温升工件；未保存结果。', '/artifacts')
    return {'run': run_record, 'case': case, 'input': input, 'result': result}
