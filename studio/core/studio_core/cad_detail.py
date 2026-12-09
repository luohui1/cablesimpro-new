"""Viewer-only remeshing of the existing OCCT copper-wire BRep.

A single thin helical face can be badly tesselated as one long surface by OCCT.
Mesh short intersections of the actual entity; never replace the original solid or STEP.
"""
from array import array
from base64 import b64encode
from io import BytesIO
from math import ceil
import sys

from . import CoreError


def refine_copper_screen(model):
    import cadquery as cq

    layer = next((row for row in model['layers']
                  if row['role'] == 'metallic_screen' and row.get('construction', {}).get('form') == 'wires'), None)
    if not layer:
        return {}
    mesh = layer['display_mesh']
    candidates = mesh['prototypes']
    identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]
    if len(candidates) != 1 or not candidates[0]['instances'] or candidates[0]['instances'][0] != identity or not layer.get('brep_text'):
        raise CoreError('CAD_DETAIL_UNAVAILABLE', '无法核对铜屏蔽丝的原始实体与实例，未生成替代显示。')

    solids = cq.Shape.importBrep(BytesIO(layer['brep_text'].encode('utf-8'))).Solids()
    if len(solids) != len(candidates[0]['instances']) or not solids[0].isValid():
        raise CoreError('CAD_DETAIL_INVALID', '铜屏蔽丝原始实体与实例不一致，未生成替代显示。')

    wire = solids[0]
    length = model['length_m'] * 1000
    extent = 2 * (model['outer_diameter_m'] * 1000 + 2)
    count = max(1, ceil(length / 15))
    vertices, indices = array('f'), array('I')
    for i in range(count):
        start, end = length * i / count, length * (i + 1) / count
        slab = cq.Workplane('XY').box(extent, extent, end - start, centered=(True, True, False)).translate((0, 0, start)).val()
        fragment = wire.intersect(slab)
        verts, triangles = fragment.tessellate(.03, .30)
        offset = len(vertices) // 3
        for vertex in verts:
            vertices.extend(vertex.toTuple())
        probe = [(start + (end - start) * mark) for mark in (.25, .5, .75)]
        coverage = [0] * len(probe)
        for a, b, c in triangles:
            zs = [verts[a].z, verts[b].z, verts[c].z]
            if ((i > 0 and all(abs(z - start) < 1e-5 for z in zs))
                    or (i < count - 1 and all(abs(z - end) < 1e-5 for z in zs))):
                continue  # synthetic slicing faces do not belong to the wire surface
            indices.extend((a + offset, b + offset, c + offset))
            low, high = min(zs), max(zs)
            for pi, z in enumerate(probe):
                if low < z < high:
                    coverage[pi] += 1
        if min(coverage) < 12:
            raise CoreError('CAD_DETAIL_MESH_INCOMPLETE', '铜屏蔽丝精细网格存在不连续区段，未显示替代形状。')
    if sys.byteorder != 'little':
        vertices.byteswap()
        indices.byteswap()
    return {layer['entity']: {
        'schema': mesh['schema'], 'unit': mesh['unit'], 'byte_order': 'little',
        'deflection_mm': .03, 'angular_deflection_rad': .30,
        'prototypes': [{
            'positions_f32': b64encode(vertices.tobytes()).decode('ascii'),
            'triangles_u32': b64encode(indices.tobytes()).decode('ascii'),
            'instances': candidates[0]['instances'],
        }],
    }}
