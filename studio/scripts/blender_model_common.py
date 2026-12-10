"""Pure helpers shared by the Blender asset exporter and its lightweight tests."""
from __future__ import annotations
import base64
import math
import re
import struct
from typing import Any

def safe_asset_name(value: str) -> str:
    text = re.sub(r"[^A-Za-z0-9._-]+", "-", str(value)).strip(".-_")
    return text[:120] or "cable-model"

def decode_display_prototype(prototype: dict[str, Any]):
    """Decode one cablesim.display-mesh/1 prototype without bpy or numpy."""
    try:
        positions = base64.b64decode(prototype["positions_f32"], validate=True)
        triangles = base64.b64decode(prototype["triangles_u32"], validate=True)
    except (KeyError, ValueError, TypeError) as error:
        raise ValueError(f"invalid display mesh base64: {error}") from error
    if not positions or len(positions) % 12:
        raise ValueError("positions must be packed little-endian float32 XYZ triples")
    if not triangles or len(triangles) % 12:
        raise ValueError("triangles must be packed little-endian uint32 triples")
    vertices = list(struct.iter_unpack("<fff", positions))
    faces = list(struct.iter_unpack("<III", triangles))
    if prototype.get("node_count", len(vertices)) != len(vertices):
        raise ValueError("node_count does not match vertex buffer")
    if prototype.get("triangle_count", len(faces)) != len(faces):
        raise ValueError("triangle_count does not match index buffer")
    if any(index >= len(vertices) for face in faces for index in face):
        raise ValueError("display mesh contains an out-of-range vertex index")
    if not all(math.isfinite(value) for vertex in vertices for value in vertex):
        raise ValueError("display mesh contains a non-finite vertex")
    return vertices, faces

def instance_matrix_rows(values, unit_scale: float = 0.001):
    """Convert CAD row-major 3x4 transforms (mm translation) to Blender 4x4."""
    if len(values) != 12 or not all(isinstance(v, (int, float)) and math.isfinite(v) for v in values):
        raise ValueError("instance transform must contain 12 finite numbers")
    return (
        (float(values[0]), float(values[1]), float(values[2]), float(values[3]) * unit_scale),
        (float(values[4]), float(values[5]), float(values[6]), float(values[7]) * unit_scale),
        (float(values[8]), float(values[9]), float(values[10]), float(values[11]) * unit_scale),
        (0.0, 0.0, 0.0, 1.0),
    )

def layer_is_approximate(layer: dict[str, Any]) -> bool:
    representation = str(layer.get("representation", ""))
    construction = layer.get("construction") or {}
    form = str(construction.get("form", ""))
    markers = ("包络", "近似", "未建", "缺少构造", "等效")
    return any(marker in representation for marker in markers) or form in {
        "unspecified", "stranded_round_compacted", "segmental"
    }
