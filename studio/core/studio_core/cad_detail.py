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


def refine_prismatic_layers(model):
    """Retessellate exact, single-solid layers from the native BRep. No new analytic shape is constructed."""
    import cadquery as cq
    from OCP.BRepTools import BRepTools
    from math import isfinite

    detail = {}
    deflection = .012  # mm; the default sealed display mesh uses .08 mm
    angle = .09  # radians; default .35
    identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]
    for row in model['layers']:
        native = row.get('display_mesh', {})
        prototypes = native.get('prototypes', [])
        if row.get('solid_count') != 1 or len(prototypes) != 1 or prototypes[0]['instances'] != [identity]:
            continue  # tape/wire compounds retain the sealed plugin's topology and instances
        if not row.get('brep_text'):
            raise CoreError('CAD_DETAIL_UNAVAILABLE', '缺少精细视图的原始 BRep。')
        solids = cq.Shape.importBrep(BytesIO(row['brep_text'].encode('utf-8'))).Solids()
        if len(solids) != 1 or not solids[0].isValid() or solids[0].Volume() <= 0:
            raise CoreError('CAD_DETAIL_INVALID', '无法核对精细视图的原生实体。')
        solid = solids[0]
        BRepTools.Clean_s(solid.wrapped)  # strip inherited caches on the imported copy, not on the saved BRep
        exact_bound = solid.BoundingBox()
        points, faces = solid.tessellate(deflection, angle)
        if not points or not faces:
            raise CoreError('CAD_DETAIL_MESH_INCOMPLETE', '精细显示网格没有完整的面。')
        if len(faces) <= prototypes[0]['triangle_count']:
            continue  # an exactly planar layer does not need extra facets
        nodes = [point.toTuple() for point in points]
        observed = [value for axis in zip(*nodes) for value in (min(axis), max(axis))]
        exact = [exact_bound.xmin, exact_bound.xmax, exact_bound.ymin, exact_bound.ymax, exact_bound.zmin, exact_bound.zmax]
        if not all(isfinite(value) and abs(value - expected) <= .06 for value, expected in zip(observed, exact)):
            raise CoreError('CAD_DETAIL_INVALID', '精细显示网格与原生外形边界不一致，保留插件原网格。')
        vertices = array('f', (coordinate for point in nodes for coordinate in point))
        indices = array('I', (index for face in faces for index in face))
        if sys.byteorder != 'little':
            vertices.byteswap()
            indices.byteswap()
        detail[row['entity']] = {
            'schema': native['schema'], 'unit': native['unit'], 'byte_order': 'little',
            'deflection_mm': deflection, 'angular_deflection_rad': angle,
            'prototypes': [{
                'positions_f32': b64encode(vertices.tobytes()).decode('ascii'),
                'triangles_u32': b64encode(indices.tobytes()).decode('ascii'),
                'node_count': len(nodes), 'triangle_count': len(faces), 'instances': [identity],
            }],
        }
    return detail
