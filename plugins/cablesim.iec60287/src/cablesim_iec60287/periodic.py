"""Periodic load response by linear superposition of a supplied, sourced step response.

This is deliberately a response-curve method: it does not synthesize cable thermal
network parameters or claim the complete IEC 60853 cyclic-rating derivation.
"""
from __future__ import annotations

from math import isfinite
from typing import Literal

from pydantic import Field, model_validator
from cablesim_sdk.base import StrictModel
from cablesim_sdk.validation import FieldValueError


class ResponsePoint(StrictModel):
    time_s: float = Field(gt=0)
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
    rated_response: list[ResponsePoint] = Field(min_length=2, max_length=10000)
    load_cycle: list[LoadSegment] = Field(min_length=1, max_length=1000)
    response_source: str = Field(min_length=1)
    source: str = Field(min_length=1)

    @model_validator(mode='after')
    def applicable(self):
        points = self.rated_response
        if any(a.time_s >= b.time_s or a.rise_k > b.rise_k for a, b in zip(points, points[1:])):
            raise FieldValueError('阶跃响应时间须严格递增，温升不得下降。', 'rated_response')
        if points[-1].rise_k < .99 * self.steady_joule_rise_k:
            raise FieldValueError('响应曲线末点未达到稳态焦耳温升的99%；不能假定长时热响应已完成。', 'rated_response')
        if points[-1].rise_k > self.steady_joule_rise_k:
            raise FieldValueError('阶跃响应不得超过同口径稳态焦耳温升。', 'rated_response')
        initial = (self.initial_current_a / self.reference_current_a) ** 2 * self.initial_to_reference_resistance_ratio
        if initial >= 1:
            raise FieldValueError('初始稳态须低于参考温限。', 'initial_current_a')
        return self


def _response(points, steady, time_s):
    if time_s <= 0:
        return 0.0
    if time_s >= points[-1].time_s:
        return points[-1].rise_k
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
    q_initial = (p.initial_current_a / p.reference_current_a) ** 2 * p.initial_to_reference_resistance_ratio
    currents = [row.current_a for row in p.load_cycle]
    q = [current * current / (p.reference_current_a ** 2) * p.initial_to_reference_resistance_ratio
         for current in currents]
    offsets, cursor = [], 0.0
    for row in p.load_cycle:
        offsets.append(cursor)
        cursor += row.duration_s
    transitions = [(offsets[0], q[0] - q_initial)]
    transitions.extend((offsets[i], q[i] - q[i - 1]) for i in range(1, len(q)))
    # Evaluate all load breakpoints and all shifted response knots inside each segment.
    sample = {0.0, period}
    for offset in offsets:
        sample.add(offset)
        sample.update(offset + point.time_s for point in points if offset + point.time_s < period)
    sample.update(min(period, offset + p.load_cycle[i].duration_s) for i, offset in enumerate(offsets))
    sample_times = sorted(sample)
    previous_peak = None
    converged = False
    peak, peak_time, cycle_rows = 0.0, 0.0, []
    # Build successively longer prehistories until the periodic cycle converges.
    for cycle_index in range(1, 2001):
        base_time = (cycle_index - 1) * period
        rows = []
        for local_time in sample_times:
            absolute_time = base_time + local_time
            rise = q_initial * p.steady_joule_rise_k
            for event_cycle in range(cycle_index):
                cycle_base = event_cycle * period
                for event_offset, delta_q in transitions:
                    age = absolute_time - (cycle_base + event_offset)
                    if age >= 0:
                        rise += delta_q * _response(points, p.steady_joule_rise_k, age)
            rows.append((local_time, rise))
        cycle_peak_time, cycle_peak = max(rows, key=lambda item: item[1])
        if previous_peak is not None and abs(cycle_peak - previous_peak) <= 1e-6:
            peak, peak_time, cycle_rows, converged = cycle_peak, cycle_peak_time, rows, True
            break
        previous_peak = cycle_peak
        peak, peak_time, cycle_rows = cycle_peak, cycle_peak_time, rows
    if not converged:
        raise FieldValueError('2000个周期内未达到周期稳态；请检查响应曲线时间范围和负荷周期。', 'rated_response')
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
        'segment_peaks': temperatures,
        'method': 'linear_superposition_of_supplied_step_response',
        'scope': 'thermally_isolated_circuit_with_supplied_rated_response',
        'clauses': ['IEC 60853-2 周期负荷响应输入边界；本能力只对已提供并注明来源的额定阶跃响应作线性叠加'],
        'limitations': [
            '不从电缆结构自动生成热网络或阶跃响应；输入响应须与参考电流、稳态焦耳温升及回路口径一致。',
            '不覆盖多回路互热、管内热路推导、非线性温度相关材料参数及完整 IEC 60853 周期额定参数推导。',
            '本结果为周期稳态温升响应，不是载流量或允许持续时间结论；需与型号温限比较后才能形成热校核结论。'
        ],
        'engineering_approval': False
    }
