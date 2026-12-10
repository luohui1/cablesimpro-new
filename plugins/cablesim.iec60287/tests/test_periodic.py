import pytest

from cablesim_iec60287.periodic import calculate


def test_periodic_constant_load_reaches_supplied_steady_rise():
    value = {
        "schema_version": "cablesim.iec60853-periodic/1",
        "circuit_id": "circuit/test",
        "scope": "thermally_isolated_circuit",
        "reference_current_a": 100.0,
        "initial_current_a": 0.0,
        "initial_to_reference_resistance_ratio": 1.0,
        "steady_joule_rise_k": 100.0,
        "rated_response": [
            {"time_s": 0.0, "rise_k": 0.0},
            {"time_s": 10.0, "rise_k": 50.0},
            {"time_s": 20.0, "rise_k": 100.0},
        ],
        "load_cycle": [{"duration_s": 60.0, "current_a": 100.0}],
        "response_source": "analytical constant-current step-response fixture",
        "source": "independent analytic check: constant load tends to supplied steady rise",
    }
    result = calculate(value)
    assert result["periodic_steady_state"] is True
    assert result["peak_temperature_rise_k"] == 100.0
    assert result["converged_cycles"] == 3


def test_periodic_square_wave_uses_repeated_cycle_boundary():
    value = {
        "schema_version": "cablesim.iec60853-periodic/1",
        "circuit_id": "circuit/test",
        "scope": "thermally_isolated_circuit",
        "reference_current_a": 100.0,
        "initial_current_a": 0.0,
        "initial_to_reference_resistance_ratio": 1.0,
        "steady_joule_rise_k": 100.0,
        "rated_response": [
            {"time_s": 0.0, "rise_k": 0.0},
            {"time_s": 10.0, "rise_k": 50.0},
            {"time_s": 20.0, "rise_k": 100.0},
        ],
        "load_cycle": [
            {"duration_s": 10.0, "current_a": 100.0},
            {"duration_s": 10.0, "current_a": 0.0},
        ],
        "response_source": "analytical linear-ramp step-response fixture",
        "source": "independent moving-average limit: 50% duty over the 20 s response window",
    }
    result = calculate(value)
    assert abs(result["peak_temperature_rise_k"] - 50.0) < 1e-6
    assert all(abs(row["temperature_rise_k"] - 50.0) < 1e-6 for row in result["segment_peaks"])


def test_initial_resistance_ratio_does_not_scale_reference_load_heat():
    value = {
        "schema_version": "cablesim.iec60853-periodic/1",
        "circuit_id": "circuit/test",
        "scope": "thermally_isolated_circuit",
        "reference_current_a": 100.0,
        "initial_current_a": 0.0,
        "initial_to_reference_resistance_ratio": 0.8,
        "steady_joule_rise_k": 100.0,
        "rated_response": [
            {"time_s": 0.0, "rise_k": 0.0},
            {"time_s": 10.0, "rise_k": 50.0},
            {"time_s": 20.0, "rise_k": 100.0},
        ],
        "load_cycle": [{"duration_s": 60.0, "current_a": 100.0}],
        "response_source": "analytical constant-current step-response fixture",
        "source": "independent analytic check: reference current retains the declared reference steady rise",
    }
    result = calculate(value)
    assert result["peak_temperature_rise_k"] == 100.0


def test_periodic_non_integral_response_horizon_keeps_steady_plateau_events():
    value = {
        "schema_version": "cablesim.iec60853-periodic/1",
        "circuit_id": "circuit/test",
        "scope": "thermally_isolated_circuit",
        "reference_current_a": 100.0,
        "initial_current_a": 0.0,
        "initial_to_reference_resistance_ratio": 1.0,
        "steady_joule_rise_k": 100.0,
        "rated_response": [
            {"time_s": 0.0, "rise_k": 0.0},
            {"time_s": 30.0, "rise_k": 100.0},
        ],
        "load_cycle": [
            {"duration_s": 10.0, "current_a": 100.0},
            {"duration_s": 10.0, "current_a": 0.0},
        ],
        "response_source": "analytical linear-ramp step-response fixture",
        "source": "independent periodic superposition check with 30 s response horizon and 20 s cycle",
    }
    result = calculate(value)
    # In periodic steady state, the 10 s high / 10 s zero waveform reaches
    # 2/3 of the steady rise at the high-to-zero transition. Older events
    # beyond the response horizon must remain at the steady plateau so that
    # complete historical cycles cancel instead of leaving a false negative.
    assert abs(result["peak_temperature_rise_k"] - (200.0 / 3.0)) < 1e-6
    assert abs(result["peak_time_in_cycle_s"] - 10.0) < 1e-9


def test_periodic_startup_is_forgotten_only_after_last_transition_reaches_plateau():
    value = {
        "schema_version": "cablesim.iec60853-periodic/1",
        "circuit_id": "circuit/test",
        "scope": "thermally_isolated_circuit",
        "reference_current_a": 100.0,
        "initial_current_a": 0.0,
        "initial_to_reference_resistance_ratio": 1.0,
        "steady_joule_rise_k": 100.0,
        "rated_response": [
            {"time_s": 0.0, "rise_k": 0.0},
            {"time_s": 31.0, "rise_k": 100.0},
        ],
        "load_cycle": [
            {"duration_s": 10.0, "current_a": 100.0},
            {"duration_s": 10.0, "current_a": 0.0},
        ],
        "response_source": "analytical linear-ramp step-response fixture",
        "source": "independent periodic superposition check with 31 s response horizon and 20 s cycle",
    }
    result = calculate(value)
    # A 31 s response horizon is not an integer multiple of the 20 s cycle.
    # The first-cycle turn-off transition must also reach the 100 K plateau
    # before the initial state can be discarded.
    assert abs(result["peak_temperature_rise_k"] - (2000.0 / 31.0)) < 1e-6
    assert result["converged_cycles"] == 4

def test_periodic_temperature_time_curve_shows_post_load_recovery_and_closes_cycle():
    value = {
        "schema_version": "cablesim.iec60853-periodic/1",
        "circuit_id": "circuit/test",
        "scope": "thermally_isolated_circuit",
        "reference_current_a": 100.0,
        "initial_current_a": 0.0,
        "initial_to_reference_resistance_ratio": 1.0,
        "steady_joule_rise_k": 100.0,
        "rated_response": [
            {"time_s": 0.0, "rise_k": 0.0},
            {"time_s": 10.0, "rise_k": 60.0},
            {"time_s": 20.0, "rise_k": 90.0},
            {"time_s": 40.0, "rise_k": 100.0},
        ],
        "load_cycle": [
            {"duration_s": 10.0, "current_a": 100.0},
            {"duration_s": 30.0, "current_a": 0.0},
        ],
        "response_source": "analytical piecewise-linear step-response fixture",
        "source": "independent pulse-and-recovery superposition check",
    }
    result = calculate(value)
    curve = result["cycle_temperature_curve"]
    assert curve[0]["time_s"] == 0.0
    assert curve[-1]["time_s"] == result["period_s"] == 40.0
    assert result["cycle_boundary_difference_k"] < 1e-9
    by_time = {row["time_s"]: row["temperature_rise_k"] for row in curve}
    assert by_time[10.0] == pytest.approx(60.0)
    assert by_time[20.0] == pytest.approx(30.0)
    assert by_time[30.0] == pytest.approx(5.0)
    assert by_time[40.0] == pytest.approx(by_time[0.0])
