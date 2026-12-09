import unittest

from backend.kernel.catalogue_core import lv_reference
from studio_core.__main__ import handle


class LowVoltageManufacturerReference(unittest.TestCase):
    def test_exactly_all_published_sku_and_installation_values(self):
        expected = {
            'P00020691-8': (246, 188, 167),
            'P00023712-2': (298, 226, 197),
            'P00012854-5': (346, 257, 223),
            'P00012410-8': (538, 375, 324),
        }
        reply = handle({'id': 'listing', 'method': 'lv.reference.products'})
        self.assertEqual({row['product_id'] for row in reply['result']}, set(expected))
        for product in reply['result']:
            sku = product['product_id']
            self.assertIn(sku, product['catalogue_url'])
            self.assertEqual(product['voltage_u_v'], 1000)
            for configuration, amps in zip(product['configurations'], expected[sku], strict=True):
                conditions = configuration['conditions']
                params = {'product_id': sku, 'conditions': conditions}
                with self.subTest(sku=sku, installation=conditions['installation']):
                    report = handle({'id': 'row', 'method': 'lv.reference.rating', 'params': params})['result']
                    self.assertEqual(report['conditions'], conditions)
                    self.assertEqual(report['ampacity_a'], amps)
                    self.assertEqual(report['evidence_grade'], 'manufacturer_reference')
                    self.assertEqual(report['source']['part_number'], sku)
                    self.assertEqual(report['source']['url'], product['catalogue_url'])
                    self.assertTrue(report['source']['field'])
                    self.assertEqual(len(report['record_sha256']), 64)
                    self.assertEqual(lv_reference.rating(**params)['record_sha256'], report['record_sha256'])

    def test_wrong_product_fields_scope_mutations_and_defaults_are_refused(self):
        ground = lv_reference.products()[0]['configurations'][1]['conditions']
        sku = 'P00020691-8'
        for prod, passed in [
            ('P00020691-x', ground),
            (['P00020691-8'], ground),
            (sku, None),
            (sku, {**ground, 'depth_m': .69}),
            (sku, {**ground, 'ambient_c': 21}),
            (sku, {**ground, 'circuit_count': True}),
            (sku, {**ground, 'max_conductor_temperature_c': '90'}),
            (sku, {**ground, 'soil_thermal_resistivity_k_m_w': 1}),
            (sku, {**ground, 'installation': 'ladder'}),
            (sku, {**ground, 'wind_speed_m_s': 0}),
            (sku, {k: v for k,v in ground.items() if k != 'depth_m'}),
        ]:
            with self.subTest(prod=prod, conditions=passed):
                result = handle({'id': 'bad', 'method': 'lv.reference.rating',
                                 'params': {'product_id': prod, 'conditions': passed}})
                self.assertNotIn('result', result)
                self.assertTrue(result['error']['code'].startswith('LV_REFERENCE_'))

    def test_result_or_list_cannot_modify_published_source_or_inputs(self):
        rows = lv_reference.products()
        air = rows[0]['configurations'][0]['conditions']
        value = lv_reference.rating(rows[0]['product_id'], air)
        old_digest = value['record_sha256']
        value['conditions']['ambient_c'] = 90
        value['source']['part_number'] = 'bad'
        self.assertEqual(lv_reference.rating(rows[0]['product_id'], air)['record_sha256'], old_digest)


if __name__ == '__main__':
    unittest.main()
