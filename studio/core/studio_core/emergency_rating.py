"""Studio bridge for the IEC 60853-2 emergency-current response subcase.

The bridge accepts a sourced rated step response and delegates all calculations
to the sealed IEC plugin. It does not synthesize cable thermal-network data.
"""
from math import isfinite

from . import CoreError, methods, runner


def _valid_current_curve(curve):
    if not isinstance(curve, list) or not curve:
        return False
    previous_time = previous_rise = previous_current = None
    for row in curve:
        if not isinstance(row, dict):
            return False
        values = (row.get('time_s'), row.get('rated_rise_k'), row.get('permissible_current_a'))
        if any(isinstance(value, bool) or not isinstance(value, (int, float)) or not isfinite(value)
               for value in values):
            return False
        time_s, rise_k, current_a = values
        if time_s <= 0 or rise_k <= 0 or current_a <= 0:
            return False
        if previous_time is not None and (
                time_s <= previous_time or rise_k < previous_rise or current_a > previous_current + 1e-9):
            return False
        previous_time, previous_rise, previous_current = time_s, rise_k, current_a
    return True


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
    if not _valid_current_curve(curve) or result.get('engineering_approval') is not False:
        raise CoreError('EMERGENCY_ARTIFACT_INVALID',
                        '插件未返回有限、正值、单调且未自动批准的应急电流曲线；未保存结果。',
                        '/artifacts/x-cablesim.iec60853-emergency/current_curve')
    return {'run': run_record, 'case': case, 'input': input, 'result': result}
