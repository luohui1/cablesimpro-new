"""One saved IEC shape crosses the real sealed geometry preparer, with no native solve."""
from copy import deepcopy

import pytest

from studio_core import CoreError, library, scene, study
from studio_core.fem_plan import prepare


@pytest.fixture(scope='module')
def saved():
    cable = library.get('system.yjq02-110kv-800')
    model = {'name': '回归样件', 'cable': cable, 'installation': scene.default_installation(cable),
             'conditions': {**scene.default_conditions(cable), 'currents_a': [600.]}}
    result = study.rate(model)
    assert result['result']['cases'][0]['status'] == 'succeeded'
    return {'schema': 'cablesim.studio.run/1', 'id': 'run-regression', 'status': 'succeeded',
            'project': {'id': 'p-regression'}, **result}


@pytest.fixture
def explicit_options():
    return {'bounds_m': [-4., -5., 4., 0.], 'mesh_sizes_m': [.04, .02], 'far_size_m': .25, 'transition_m': .3,
            'max_nodes': 25000, 'source': '软件回归用显式几何；不是工程验证', 'equivalent_layers_acknowledged': True,
            'material_thermal_resistivity': {
                'material/cu': {'thermal_resistivity': 1 / 390, 'source': '软件回归的合成数值'},
            }}


def test_uses_exact_frozen_domain_and_validates_two_explicit_mesh_cases(saved, explicit_options):
    before = deepcopy(saved)
    plan = prepare(saved, explicit_options)
    assert plan['schema'] == 'cablesim.studio.hpc-plan/1'
    assert plan['method']['capability'] == 'iec-thermal-field'
    assert plan['studio_plan']['request_sha256'] == saved['request_sha256']
    assert plan['studio_plan']['solve'] == plan['studio_plan']['native_preflight'] == 'not_run'
    assert plan['studio_plan']['submission'] == 'not_sent'
    assert len(plan['cases']) == 2
    assert [row['parameters']['mesh']['size_m'] for row in plan['cases']] == [.04, .02]
    for case in plan['cases']:
        assert case['input'] == saved['request']['cases'][0]['input']
        assert case['parameters']['iec']['operation'] == 'temperature'
        assert case['parameters']['iec']['solver']['initial_sheath_temperature_k'] > 273.15
    assert saved == before


@pytest.mark.parametrize('change', [
    {'equivalent_layers_acknowledged': False},
    {'material_thermal_resistivity': {}},
    {'material_thermal_resistivity': {'material/soil': {'thermal_resistivity': 1.23, 'source': '合成'}}},
    {'bounds_m': [-.01, -.02, .01, 0.]},
    {'mesh_sizes_m': [.5]},
    {'mesh_sizes_m': [.02, .02]},
])
def test_refuses_missing_evidence_bad_bounds_mesh_and_replacing_saved_material(saved, explicit_options, change):
    with pytest.raises(CoreError):
        prepare(saved, {**explicit_options, **change})


def test_refuses_wrong_current_plugin_pin_and_foreign_snapshot(saved, explicit_options):
    with pytest.raises(CoreError, match='封签不同'):
        prepare({**saved, 'manifest_sha256': 'f' * 64}, explicit_options)
    malformed = deepcopy(saved)
    malformed['document'] = deepcopy(malformed['document'])
    malformed['document']['sections'][0]['kind'] = 'air'
    with pytest.raises(CoreError, match='不一致'):
        prepare(malformed, explicit_options)
