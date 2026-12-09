"""Manufacturer table evidence is not a ready engineering model."""
from unittest import TestCase

from backend.kernel.catalogue_core import catalogue


class PrysmianEvidenceTest(TestCase):
    def setUp(self):
        self.evidence = catalogue.tables('prysmian_mv_steel_tape_evidence')

    def test_prysmian_table_preserves_manufacturer_values_and_voltage_groups(self):
        evidence = self.evidence
        table = evidence['tables'][0]
        keys = [column[0] for column in table['columns']]
        assert table['cores'] == 3
        assert table['designations'] == ['YJV22', 'YJLV22']
        assert len(keys) == len(set(keys))
        assert all(len(row) == len(keys) for row in table['rows'])
        rows = {(row[0], row[1]): dict(zip(keys, row)) for row in table['rows']}
        assert set(rows) == {('6/6, 6/10', 240), ('6/6, 6/10', 300), ('26/35', 240), ('26/35', 300)}
        first = rows['6/6, 6/10', 240]
        assert (first['conductor_diameter'], first['diameter_over_metallic_screen'], first['outer_diameter']) == (18.3, 27.8, 72.8)
        assert (first['r20_max:YJV22'], first['r20_max:YJLV22']) == (.08, .13)
        second = rows['26/35', 300]
        assert (second['diameter_over_separation_sheath'], second['armour_tape_thickness'], second['diameter_over_armour']) == (103.0, .8, 105.8)
        assert evidence['source']['url'].endswith('#page=19')
        assert evidence['source']['sha256'] == '1380ef9dd07c169a616af03d47223e56b02768081bda8758336dee577acb0d6a'


    def test_prysmian_evidence_cannot_enter_library_as_a_computable_product(self):
        evidence = self.evidence
        assert evidence['status'] == 'evidence_only'
        assert 'import_declaration' not in evidence
        with self.assertRaisesRegex(KeyError, 'import_declaration'):
            catalogue.table_series(evidence, 'three-core-steel-tape')
