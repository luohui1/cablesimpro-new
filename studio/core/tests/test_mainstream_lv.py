"""Boundaries of the public Prysmian nominal 0.6/1 kV source drafts."""
from math import isclose
from unittest import TestCase

from backend.kernel.catalogue_core.mainstream_lv import drafts


class MainstreamLowVoltageTests(TestCase):
    def test_copper_and_aluminium_rows_preserve_public_inputs_without_implied_properties(self):
        expected = {
            'lv-prysmian-yjv': [(.0162, .00027), (.0194, .00015), (.0233, .00010), (.0258, .00008)],
            'lv-prysmian-yjlv': [(.0162, .00044), (.0194, .00025), (.0233, .00016), (.0258, .00013)],
        }
        items = drafts()
        assert {bundle['key'] for bundle in items} == expected.keys()
        for bundle in items:
            series = bundle['series']
            assert series['origin'] == 'public'
            assert series['source']['location'].endswith('Power%20Cable.pdf#page=3')
            assert series['source']['sha256'] == '1380ef9dd07c169a616af03d47223e56b02768081bda8758336dee577acb0d6a'
            assert [row['area_mm2'] for row in bundle['rows']] == [70, 120, 185, 240]
            for row, (expected_od, expected_r20) in zip(bundle['rows'], expected[bundle['key']]):
                entry = row['entry']
                assert row['ok'] and entry['state'] == 'public'
                assert entry['method_defaults'] == {} and entry['method_parameters'] == {}
                assert row['closure']['residual_mm'] == 0 and row['closure']['placed_in'] is None
                assert isclose(entry['summary']['outer_diameter_m'], expected_od)
                assert isclose(entry['summary']['r20_ohm_m'], expected_r20)
                cable = entry['payload']['cable_type']
                conductor = cable['cores'][0]['conductor']
                assert conductor['form'] == 'unspecified' and conductor['r20_basis'] == 'manufacturer_limit'
                assert not any(field in conductor for field in ('wire_count', 'wire_diameter', 'lay_count', 'lay_factor'))
                assert [layer['role'] for layer in cable['common_layers']] == ['insulation', 'oversheath']
                assert {'NOMINAL_GEOMETRY_ONLY', 'RATING_NOT_APPLICABLE'} == {warning['code'] for warning in row['warnings']}


    def test_drafts_calls_do_not_share_mutable_state(self):
        first = drafts()
        first[0]['rows'][0]['warnings'][0]['code'] = 'modified'
        assert drafts()[0]['rows'][0]['warnings'][0]['code'] == 'NOMINAL_GEOMETRY_ONLY'
