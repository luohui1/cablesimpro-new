"""Periodic load response by linear superposition of a supplied, sourced step response.

This is deliberately a response-curve method: it does not synthesize cable thermal
network parameters or claim the complete IEC 60853 cyclic-rating derivation.
"""
from __future__ import annotations

from math import ceil
from typing import Literal

from pydantic import Field, model_validator
from cablesim_sdk.base import StrictModel
from cablesim_sdk.validation import FieldValueError


class ResponsePoint(StrictModel):
    time_s: float = Field(ge=0)
    rise_k: float = Field(ge=0)


class LoadSegment(StrictModel):
    duration_s: float = Field(gt=0)
    current_a: float = Field(ge=0)


class Periodic(StrictModel):
    schema_version: Literal['cablesim.iec60853-periodic/1']
    circuit_id: str = Field(min_length=1)
    scope: Literal['thermally_isolated_circuit']
    reference_current_a: float = Field(gt=0)
    initial_current_a: float = Field(ge=0)
    initial_to_reference_resistance_ratio: float = Field(gt=0, le=1)
    steady_joule_rise_k: float = Field(gt=0)
    rated_response: list[ResponsePoint] = Field(min_length=2, max_length=2000)
    load_cycle: list[LoadSegment] = Field(min_length=1, max_length=100)
    response_source: str = Field(min_length=1)
    source: str = Field(min_length=1)

    @model_validator(mode='after')
    def applicable(self):
        points = self.rated_response
        if points[0].time_s != 0 or points[0].rise_k != 0:
            raise FieldValueError('阶跃响应必须从时间0、温升0开始；不隐含未记录的初始响应。', 'rated_response')
        if any(a.time_s >= b.time_s or a.rise_k > b.rise_k for a, b in zip(points, points[1:])):
            raise FieldValueError('阶跃响应时间须严格递增，温升不得下降。', 'rated_response')
        if abs(points[-1].rise_k - self.steady_joule_rise_k) > 1e-6 * max(self.steady_joule_rise_k, 1.0):
            raise FieldValueError('阶跃响应必须包含与声明稳态焦耳温升一致的末点；不能对未观测尾部作外推。', 'rated_response')
        initial = (self.initial_current_a / self.reference_current_a) ** 2 * self.initial_to_reference_resistance_ratio
        if initial >= 1:
            raise FieldValueError('初始稳态须低于参考温限。', 'initial_current_a')
        return self


def _response(points, steady, time_s):
    if time_s <= 0:
        return 0.0
    if time_s >= points[-1].time_s:
        return steady
    lo, hi = 0, len(points) - 1
    while hi - lo > 1:
        mid = (lo + hi) // 2
        if points[mid].time_s <= time_s:
            lo = mid
        else:
            hi = mid
    a, b = points[lo], points[hi]
    return a.rise_k + (b.rise_k - a.rise_k) * (time_s - a.time_s) / (b.time_s - a.time_s)


def calculate(value):
    p = Periodic.model_validate(value)
    points = p.rated_response
    period = sum(row.duration_s for row in p.load_cycle)
    response_horizon = points[-1].time_s
    memory_cycles = max(1, ceil(response_horizon / period))
    if memory_cycles > 2000:
        raise FieldValueError('响应时间相对负荷周期过长；当前能力最多保留2000个历史周期。', 'rated_response')
    q_initial = (p.initial_current_a / p.reference_current_a) ** 2 * p.initial_to_reference_resistance_ratio
    currents = [row.current_a for row in p.load_cycle]
    q = [current * current / (p.reference_current_a ** 2) for current in currents]
    offsets, cursor = [], 0.0
    for row in p.load_cycle:
        offsets.append(cursor)
        cursor += row.duration_s
    internal_events = [(offsets[i], q[i] - q[i - 1]) for i in range(1, len(q))]
    first_events = [(0.0, q[0] - q_initial), *internal_events]
    repeated_events = [(0.0, q[0] - q[-1]), *internal_events]

    # Piecewise-linear step responses have extrema only at shifted response knots.
    sample = {0.0, period, *offsets}
    for offset in offsets:
        for point in points:
            sample.add((offset + point.time_s) % period)
    sample_times = sorted(sample)
    if len(sample_times) > 5000:
        raise FieldValueError('负荷分段与响应曲线组合产生过多采样节点；请先按关键拐点精简输入。', 'rated_response')
    estimated_work = len(sample_times) * (len(first_events) + (memory_cycles + 1) * len(repeated_events))
    if estimated_work > 20_000_000:
        raise FieldValueError('周期响应计算规模超过安全上限；请减少响应节点、负荷分段或响应时间/周期比。', 'load_cycle')

    # At this cycle, the initial state has fully decayed. Older repeated cycles
    # contribute only their steady plateau; their step changes sum to zero.
    # The first cycle is transient, not a periodic predecessor. Wait until its last
    # internal load transition has reached the response plateau before declaring
    # the startup state forgotten; ceil(horizon / period) alone can stop one cycle early.
    cycle_index = memory_cycles + 2
    base_time = (cycle_index - 1) * period
    cycle_rows = []
    for local_time in sample_times:
        absolute_time = base_time + local_time
        rise = q_initial * p.steady_joule_rise_k
        for event_offset, delta_q in first_events:
            age = absolute_time - event_offset
            if age >= 0:
                rise += delta_q * _response(points, p.steady_joule_rise_k, age)
        for event_cycle in range(1, cycle_index):
            cycle_base = event_cycle * period
            for event_offset, delta_q in repeated_events:
                age = absolute_time - (cycle_base + event_offset)
                if age >= 0:
                    rise += delta_q * _response(points, p.steady_joule_rise_k, age)
        cycle_rows.append((local_time, rise))

    peak_time, peak = max(cycle_rows, key=lambda item: item[1])
    if not cycle_rows or cycle_rows[0][0] != 0.0 or cycle_rows[-1][0] != period:
        raise ValueError('周期温度曲线缺少完整的0至周期末端点；拒绝输出不闭合曲线。')
    boundary_gap = abs(cycle_rows[0][1] - cycle_rows[-1][1])
    if boundary_gap > 1e-7 * max(p.steady_joule_rise_k, 1.0):
        raise ValueError('周期温度曲线首末边界未闭合；拒绝将未收敛周期伪装为稳态。')
    temperatures = []
    for i, row in enumerate(p.load_cycle):
        start, end = offsets[i], offsets[i] + row.duration_s
        candidates = [(t, rise) for t, rise in cycle_rows if start <= t <= end]
        t, rise = max(candidates, key=lambda item: item[1]) if candidates else (start, 0.0)
        temperatures.append({'segment': i + 1, 'duration_s': row.duration_s, 'current_a': row.current_a,
                             'peak_time_in_cycle_s': t, 'temperature_rise_k': rise})
    return {
        'schema': 'cablesim.iec60853-periodic-result/1',
        'input': p.model_dump(mode='json'),
        'period_s': period,
        'periodic_steady_state': True,
        'converged_cycles': cycle_index,
        'peak_temperature_rise_k': peak,
        'peak_time_in_cycle_s': peak_time,
        'cycle_temperature_curve': [
            {'time_s': time_s, 'temperature_rise_k': rise_k}
            for time_s, rise_k in cycle_rows
        ],
        'cycle_boundary_difference_k': boundary_gap,
        'segment_peaks': temperatures,
        'method': 'finite_memory_linear_superposition_of_supplied_step_response',
        'scope': 'thermally_isolated_circuit_with_supplied_rated_response',
        'clauses': ['IEC 60853-2 周期负荷响应输入边界；本能力只对已提供并注明来源的额定阶跃响应作线性叠加'],
        'limitations': [
            '不从电缆结构自动生成热网络或阶跃响应；输入响应须与参考电流、稳态焦耳温升及回路口径一致。',
            '不覆盖多回路互热、管内热路推导、非线性温度相关材料参数及完整 IEC 60853 周期额定参数推导。',
            '本结果为周期稳态温升响应，不是载流量或允许持续时间结论；需与型号温限比较后才能形成热校核结论。',
            '仅对已达到声明稳态值的有限阶跃响应作周期线性叠加；超出采样/计算规模上限时明确拒算。'
        ],
        'engineering_approval': False
    }
