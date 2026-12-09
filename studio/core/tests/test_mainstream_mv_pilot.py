"""Public p19 anchors and genuine steady-kernel output of the locked reference."""
from copy import deepcopy
from math import isclose
import unittest

from backend.kernel.catalogue_core import mainstream_mv_pilot, scene
from studio_core.__main__ import handle


def _rate(entry):
    payload = {'name': entry['name'], 'cable': entry, 'installation': scene.default_installation(entry),
               'conditions': {**scene.default_conditions(entry), 'currents_a': [250.0]}}
    reply = handle({'id': 1, 'method': 'study.rate', 'params': {'scene': payload}})
    assert 'result' in reply, reply
    rating = reply['result']
    assert rating['summary']['status'] == 'succeeded', rating['summary']
    assert rating['method_card']['tier']['tier'] == 'reference'
    return rating['summary']['ampacity']['value_a']


class MainstreamMvPilotTest(unittest.TestCase):
    def test_p19_armoured_demo_has_exact_anchors_and_does_not_import_p17(self):
        group, = mainstream_mv_pilot.drafts()
        assert group['key'] == 'prysmian-6-10-yjv22-3c-reference'
        series = group['series']
        assert not group['excluded']
        assert (series['designation'], series['origin'], series['u0_v'], series['u_v']) == ('YJV22', 'demo', 6000, 10000)
        assert series['standards'] == []
        assert '#page=19' in series['source']['location']
        assert '#page=17' not in series['source']['location']
        assert series['source']['sha256'] == '1380ef9dd07c169a616af03d47223e56b02768081bda8758336dee577acb0d6a'
        assert [row['area_mm2'] for row in group['rows']] == [240, 300]
        for row, expected_outer, r20 in zip(group['rows'], (72.8, 78.4), (.00008, .00006)):
            assert row['ok'] and row['derivation']['locked_reference']
            entry = row['entry']
            assert entry['state'] == 'demo'
            assert entry['payload']['cable_type']['cores'][0]['conductor']['r20_basis'] == 'manufacturer_limit'
            assert isclose(entry['summary']['r20_ohm_m'], r20, abs_tol=1e-14)
            assert isclose(entry['summary']['outer_diameter_m'] * 1000, expected_outer, abs_tol=1e-8)
            arm = next(layer for layer in entry['payload']['cable_type']['common_layers'] if layer['role'] == 'armour')
            assert arm['tape_count'] == 2 and arm['nominal_tape_thickness'] == .0005
            assert arm['thickness'] == .001


    def test_p19_steady_solver_and_screen_assumption_sensitivity(self):
        group, = mainstream_mv_pilot.drafts()
        for row, expected in zip(group['rows'], (452.7608, 521.52135)):
            entry = row['entry']
            baseline = _rate(entry)
            assert isclose(baseline, expected, abs_tol=.01)
            compared = []
            for factor in (.8, 1.2):
                trial = deepcopy(entry)
                for core in trial['payload']['cable_type']['cores']:
                    screen = next(layer for layer in core['layers'] if layer['role'] == 'metallic_screen')
                    screen['longitudinal_r20'] *= factor
                    assert 'tape_width' not in screen  # an envelope, not a fabricated wrap
                compared.append(_rate(trial))
            # Different assumed Rs20 values do change current; not a manufacturer interval.
            assert abs(compared[1] - compared[0]) > .1
            print(f"3×{row['area_mm2']:g}: {baseline:.2f} A; sensitivity Rs20×0.8={compared[0]:.2f} A, ×1.2={compared[1]:.2f} A")
