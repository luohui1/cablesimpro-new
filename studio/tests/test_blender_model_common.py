from __future__ import annotations
import base64
import struct
import sys
from pathlib import Path
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from blender_model_common import decode_display_prototype, instance_matrix_rows, layer_is_approximate, safe_asset_name

class BlenderModelCommonTests(unittest.TestCase):
    def prototype(self):
        return {
            "positions_f32": base64.b64encode(struct.pack("<9f", 0,0,0, 1,0,0, 0,1,0)).decode(),
            "triangles_u32": base64.b64encode(struct.pack("<3I", 0,1,2)).decode(),
            "node_count": 3, "triangle_count": 1,
        }

    def test_decode_mesh(self):
        vertices, faces = decode_display_prototype(self.prototype())
        self.assertEqual(len(vertices), 3)
        self.assertEqual(faces, [(0,1,2)])

    def test_rejects_bad_index(self):
        data = self.prototype()
        data["triangles_u32"] = base64.b64encode(struct.pack("<3I", 0,1,3)).decode()
        with self.assertRaisesRegex(ValueError, "out-of-range"):
            decode_display_prototype(data)

    def test_instance_translation_uses_metres(self):
        rows = instance_matrix_rows([1,0,0,12, 0,1,0,0, 0,0,1,0])
        self.assertAlmostEqual(rows[0][3], 0.012)
        self.assertEqual(rows[3], (0,0,0,1))

    def test_approximation_is_disclosed(self):
        self.assertTrue(layer_is_approximate({"representation":"紧压导体设计外径包络"}))
        self.assertFalse(layer_is_approximate({"representation":"圆绞合螺旋单丝","construction":{"form":"stranded_round"}}))

    def test_safe_name(self):
        self.assertEqual(safe_asset_name("public.型号 / 3x240"), "public.-3x240")

if __name__ == "__main__":
    unittest.main()
