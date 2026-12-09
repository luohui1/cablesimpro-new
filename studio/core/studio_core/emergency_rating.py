"""Studio bridge for the IEC 60853-2 emergency-current response subcase.

The bridge accepts a sourced rated step response and delegates all calculations
to the sealed IEC plugin. It does not synthesize cable thermal-network data.
"""
from . import CoreError, methods, runner


def run(input):
    if not isinstance(input, dict) or input.get('schema_version') != 'cablesim.iec60853-emergency/1':
        raise CoreError('EMERGENCY_INPUT_SCHEMA', '应急响应必须使用 cablesim.iec60853-emergency/1 输入契约。', '/input/schema_version')
    run_record = runner.run(methods.IEC, 'iec60853-emergency', [
        {'case_id': 'emergency', 'input': input, 'parameters': {}},
    ])
    case = run_record['cases'][0]
    if case.get('status') != 'succeeded':
        error = case.get('error') or {}
        raise CoreError(error.get('code', 'EMERGENCY_RATING_FAILED'),
                        error.get('message', '应急响应计算失败；未保存结果。'),
                        error.get('path') or '/input')
    result = case.get('artifacts', {}).get('x-cablesim.iec60853-emergency')
    curve = result.get('current_curve') if isinstance(result, dict) else None
    if (not isinstance(curve, list) or not curve or not isinstance(curve[0], dict)
            or not isinstance(curve[0].get('permissible_current_a'), (int, float))):
        raise CoreError('EMERGENCY_ARTIFACT_MISSING', '插件未返回有效的应急电流曲线工件；未保存结果。', '/artifacts')
    return {'run': run_record, 'case': case, 'input': input, 'result': result}
