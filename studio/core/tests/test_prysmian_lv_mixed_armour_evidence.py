"""The manufacturer mixed-core pages are data evidence and never calculation inputs."""
from unittest import TestCase

from backend.kernel.catalogue_core import catalogue


class PrysmianLvMixedArmourEvidenceTest(TestCase):
    def setUp(self):
        self.evidence = catalogue.tables('prysmian_lv_mixed_armour_evidence')

    def test_source_table_maps_main_and_smaller_core_independently(self):
        data = self.evidence
        self.assertEqual((data['u0_v'], data['u_v'], data['um_v']), (600, 1000, 1200))
        self.assertTrue(data['source']['url'].endswith('#page=9'))
        self.assertEqual(data['source']['sha256'], '1380ef9dd07c169a616af03d47223e56b02768081bda8758336dee577acb0d6a')
        for table, main_cores, printed in zip(
            data['tables'], (3, 4),
            (((35.9, 38.4, 44.2, 2687), (55.3, 57.8, 65.2, 5565)),
             ((40.2, 42.7, 48.7, 3115), (62.1, 64.6, 72.4, 6621))), strict=True,
        ):
            with self.subTest(table=table['id']):
                self.assertEqual((table['cores'], table['main_cores'], table['earth_cores']), (main_cores + 1, main_cores, 1))
                self.assertEqual(table['designations'], ['YJV22', 'YJLV22'])
                keys = [column[0] for column in table['columns']]
                self.assertEqual(len(set(keys)), len(keys))
                rows = [dict(zip(keys, row, strict=True)) for row in table['rows']]
                self.assertEqual([(row['main_area'], row['earth_area']) for row in rows], [(95, 50), (240, 120)])
                self.assertEqual(tuple((row['inner_covering_outer_diameter'], row['diameter_over_armour'],
                                        row['outer_diameter'], row['weight:YJLV22']) for row in rows), printed)
                self.assertEqual((rows[1]['main_conductor_diameter'], rows[1]['earth_conductor_diameter']), (18.3, 12.9))
                self.assertEqual((rows[1]['main_r20_max:YJV22'], rows[1]['earth_r20_max:YJV22']), (.08, .15))
                self.assertNotIn('neutral_area', keys)

    def test_evidence_is_not_an_import_declaration(self):
        self.assertEqual(self.evidence['status'], 'evidence_only')
        self.assertNotIn('import_declaration', self.evidence)
        for group in ('three-plus-one', 'four-plus-one'):
            with self.subTest(group=group), self.assertRaisesRegex(KeyError, 'import_declaration'):
                catalogue.table_series(self.evidence, group)
