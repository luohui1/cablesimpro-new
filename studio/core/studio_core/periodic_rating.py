"""Studio bridge for the IEC 60853 supplied-response periodic load workflow.

The operation deliberately accepts only a fully sourced response curve and a
complete periodic load cycle. It does not synthesize cable thermal parameters.
"""
from math import isfinite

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
    curve = result.get('cycle_temperature_curve')
    period = result.get('period_s')
    boundary_gap = result.get('cycle_boundary_difference_k')
    steady = input.get('steady_joule_rise_k')
    if (not isinstance(curve, list) or len(curve) < 2 or not isinstance(curve[0], dict)
            or not isinstance(curve[-1], dict) or not isinstance(period, (int, float))
            or not isinstance(boundary_gap, (int, float)) or not isinstance(steady, (int, float))):
        raise CoreError('PERIODIC_CURVE_MISSING', '插件未返回完整的周期温升—时间曲线；未保存结果。', '/artifacts')
    if (not isfinite(float(period)) or period <= 0 or not isfinite(float(boundary_gap))
            or not isfinite(float(steady)) or curve[0].get('time_s') != 0
            or curve[-1].get('time_s') != period
            or any(not isinstance(row, dict) or not isinstance(row.get('time_s'), (int, float))
                   or not isinstance(row.get('temperature_rise_k'), (int, float))
                   or not isfinite(float(row['time_s'])) or not isfinite(float(row['temperature_rise_k']))
                   or index > 0 and row['time_s'] <= curve[index - 1]['time_s']
                   for index, row in enumerate(curve))
            or boundary_gap < 0 or boundary_gap > 1e-7 * max(float(steady), 1.0)):
        raise CoreError('PERIODIC_CURVE_INVALID', '周期温升曲线缺少闭合边界、有限节点或严格递增时间；未保存结果。', '/artifacts')
    return {'run': run_record, 'case': case, 'input': input, 'result': result}
