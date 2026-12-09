"""Public mixed-core drafts are not released products or ampacity inputs."""
from itertools import combinations
from math import hypot, isclose
from unittest import TestCase

from backend.kernel.catalogue_core.mainstream_lv_mixed import drafts


class MixedLowVoltageDraftTests(TestCase):
    def test_exact_catalogue_rows_and_frozen_model_scope(self):
        dimensions = (
            (70, 35, 9.9, 7.0, 12.3, 9.0, (.27, .52), (.44, .87)),
            (120, 70, 12.9, 9.9, 15.5, 12.3, (.15, .27), (.25, .44)),
            (185, 95, 16.0, 11.5, 19.4, 13.9, (.10, .19), (.16, .32)),
            (240, 120, 18.3, 12.9, 21.9, 15.5, (.08, .15), (.13, .25)),
        )
        references = {
            3: [(32.7, 2610, 1168), (40.9, 4353, 1780), (49.7, 6563, 2665), (55.7, 8744, 3648)],
            4: [(36.6, 3232, 1377), (46.0, 5541, 2246), (56.1, 8464, 3455), (63.0, 10835, 4277)],
        }
        groups = drafts()
        self.assertEqual({g['key'] for g in groups}, {f'lv-prysmian-{model}-{phases}p1'
                         for model in ('yjv', 'yjlv') for phases in (3, 4)})
        for group in groups:
            series = group['series']
            phases = series['cores'] - 1
            aluminum = series['designation'] == 'YJLV'
            self.assertEqual((series['origin'], series['u0_v'], series['u_v']), ('public', 600, 1000))
            self.assertEqual(series['standards'], [])
            self.assertIn('Power%20Cable.pdf#page=5', series['source']['location'])
            self.assertEqual(series['source']['sha256'], '1380ef9dd07c169a616af03d47223e56b02768081bda8758336dee577acb0d6a')
            self.assertIn('当前载流量方法不适用于', group['cad_only_reason'])
            self.assertEqual(len(group['rows']), 4)
            for row, dims, outside in zip(group['rows'], dimensions, references[phases]):
                area, aux, dc, da, ic, ia, r_cu, r_al = dims
                outer, mass_cu, mass_al = outside
                with self.subTest(spec=row['entry']['id']):
                    self.assertTrue(row['ok'])
                    self.assertTrue(row['derivation']['locked_reference'])
                    self.assertEqual(row['key'], f'{phases}×{area}+1×{aux}')
                    entry = row['entry']
                    self.assertEqual(entry['id'], f"{group['key']}.{phases}x{area}-1x{aux}")
                    self.assertEqual(entry['version'], '1')
                    self.assertEqual(entry['method_defaults'], {})
                    self.assertEqual(entry['method_parameters'], {})
                    self.assertEqual(entry['summary']['cores'], phases + 1)
                    self.assertEqual(entry['summary']['area_mm2'], area)
                    self.assertAlmostEqual(entry['summary']['outer_diameter_m'] * 1000, outer)
                    self.assertAlmostEqual(row['closure']['residual_mm'], 0)
                    fields = {item['key']: item for item in row['structure']}
                    self.assertEqual(fields['weight']['value'], mass_al if aluminum else mass_cu)
                    self.assertEqual(fields['auxiliary_area']['value'], aux)
                    self.assertEqual(fields['auxiliary_area']['origin'], 'table')
                    self.assertEqual(fields['filler_radial_margin']['origin'], 'series')
                    self.assertEqual(fields['oversheath_thickness']['origin'], 'series')
                    self.assertIn('不是厂家数据', fields['oversheath_thickness']['basis'])
                    self.assertIn('不指定 N/PE', next(item['message'] for item in row['warnings'] if item['code'] == 'AUXILIARY_CORE_LABEL'))
                    cable = entry['payload']['cable_type']
                    self.assertEqual(cable['construction'], 'multi_core')
                    self.assertNotIn('core_lay_length', cable)
                    self.assertEqual([layer['role'] for layer in cable['common_layers']], ['filler', 'oversheath'])
                    r20 = r_al if aluminum else r_cu
                    radii = []
                    for i, core in enumerate(cable['cores']):
                        is_aux = i == phases
                        conductor = core['conductor']
                        self.assertEqual(conductor['form'], 'unspecified')
                        self.assertEqual(conductor['r20_basis'], 'manufacturer_limit')
                        self.assertFalse({'wire_count', 'wire_diameter', 'lay_length'}.intersection(conductor))
                        self.assertAlmostEqual(conductor['nominal_area'] * 1e6, aux if is_aux else area)
                        self.assertAlmostEqual(conductor['diameter'] * 1000, da if is_aux else dc)
                        self.assertAlmostEqual(conductor['r20'] * 1000, r20[int(is_aux)])
                        actual_radius = conductor['diameter'] / 2 + core['layers'][0]['thickness']
                        self.assertAlmostEqual(actual_radius * 2000, ia if is_aux else ic)
                        radii.append((core['x'], core['z'], actual_radius))
                    for (x1, z1, radius1), (x2, z2, radius2) in combinations(radii, 2):
                        self.assertGreaterEqual(hypot(x2 - x1, z2 - z1) - radius1 - radius2, .0001 - 1e-10)
                    outer_radial = max(hypot(x, z) + r for x, z, r in radii) + sum(layer['thickness'] for layer in cable['common_layers'])
                    self.assertTrue(isclose(2 * outer_radial * 1000, outer, abs_tol=1e-8, rel_tol=0))

    def test_fresh_drafts_do_not_share_mutable_state(self):
        altered = drafts()
        altered[0]['rows'][0]['derivation']['locked_reference'] = False
        self.assertTrue(drafts()[0]['rows'][0]['derivation']['locked_reference'])
