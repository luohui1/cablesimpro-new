import pytest

from studio_core import CoreError, emergency_rating


def _input():
    return {
        'schema_version': 'cablesim.iec60853-emergency/1',
        'circuit_id': 'circuit/test',
        'scope': 'thermally_isolated_circuit',
    }


def _run_record(curve, *, engineering_approval=False):
    case = {
        'case_id': 'emergency',
        'status': 'succeeded',
        'artifacts': {'x-cablesim.iec60853-emergency': {
            'current_curve': curve,
            'engineering_approval': engineering_approval,
        }},
    }
    return {'cases': [case]}


def test_emergency_bridge_accepts_a_finite_monotonic_current_curve(monkeypatch):
    curve = [
        {'time_s': 60.0, 'rated_rise_k': 10.0, 'permissible_current_a': 900.0},
        {'time_s': 600.0, 'rated_rise_k': 20.0, 'permissible_current_a': 700.0},
    ]
    monkeypatch.setattr(emergency_rating.runner, 'run', lambda *args, **kwargs: _run_record(curve))
    result = emergency_rating.run(_input())
    assert result['result']['current_curve'] == curve
    assert result['result']['engineering_approval'] is False


@pytest.mark.parametrize('curve', [
    [{'time_s': 60.0, 'rated_rise_k': 10.0, 'permissible_current_a': float('nan')}],
    [
        {'time_s': 60.0, 'rated_rise_k': 10.0, 'permissible_current_a': 700.0},
        {'time_s': 30.0, 'rated_rise_k': 20.0, 'permissible_current_a': 600.0},
    ],
    [
        {'time_s': 60.0, 'rated_rise_k': 10.0, 'permissible_current_a': 700.0},
        {'time_s': 120.0, 'rated_rise_k': 20.0, 'permissible_current_a': 800.0},
    ],
])
def test_emergency_bridge_refuses_malformed_or_nonmonotonic_curves(monkeypatch, curve):
    monkeypatch.setattr(emergency_rating.runner, 'run', lambda *args, **kwargs: _run_record(curve))
    with pytest.raises(CoreError) as refused:
        emergency_rating.run(_input())
    assert refused.value.code == 'EMERGENCY_ARTIFACT_INVALID'


def test_emergency_bridge_never_accepts_automatic_engineering_approval(monkeypatch):
    curve = [{'time_s': 60.0, 'rated_rise_k': 10.0, 'permissible_current_a': 900.0}]
    monkeypatch.setattr(emergency_rating.runner, 'run',
                        lambda *args, **kwargs: _run_record(curve, engineering_approval=True))
    with pytest.raises(CoreError) as refused:
        emergency_rating.run(_input())
    assert refused.value.code == 'EMERGENCY_ARTIFACT_INVALID'
