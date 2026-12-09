"""Product geometry must survive a STEP round trip through the actual CAD kernel."""
from copy import deepcopy

import pytest

from studio_core import CoreError, geometry, library

cq = pytest.importorskip('cadquery', reason='Install the cable-geometry plugin requirements to verify native CAD.')


def test_saved_structure_exports_valid_solids_with_matching_dimensions(tmp_path):
    entry = library.get('huayuan.yjv22-15kv-240')
    before = deepcopy(entry)
    result = geometry.build(entry)
    assert entry == before
    assert result['method']['plugin_id'] == 'cablesim.cable-geometry'
    assert len(result['artifact_sha256']) == 64
    model = result['model']
    assert model['schema'] == 'cablesim.cad-model/1'
    assert model['step_unit'] == 'mm'
    target = tmp_path / 'cable.step'
    target.write_text(model['step_text'], encoding='utf-8')
    imported = cq.importers.importStep(str(target))
    solids = imported.solids().vals()
    assert solids and all(solid.isValid() and solid.Volume() > 0 for solid in solids)
    bounds = cq.Compound.makeCompound(solids).BoundingBox()
    assert bounds.zlen == pytest.approx(model['length_m'] * 1000, abs=.01)
    assert bounds.xlen == pytest.approx(model['outer_diameter_m'] * 1000, abs=.01)
    assert bounds.ylen == pytest.approx(model['outer_diameter_m'] * 1000, abs=.01)
    assert all(layer['display_mesh']['unit'] == 'mm' for layer in model['layers'])


def test_unsupported_corrugation_is_refused_without_substitute_shape():
    with pytest.raises(CoreError, match='波纹'):
        geometry.build(library.get('public.qifan.yjlw03-110kv-800'))


def test_stranded_conductor_requires_manufacturing_parameters():
    entry = deepcopy(library.get('huayuan.yjv22-15kv-240'))
    conductor = entry['payload']['cable_type']['cores'][0]['conductor']
    conductor['form'] = 'stranded_round'
    conductor.pop('wire_count', None)
    with pytest.raises(CoreError, match='单丝'):
        geometry.build(entry)


def test_yjv72_design_recipe_round_trips_as_separate_native_solids(tmp_path):
    from hashlib import sha256

    result = geometry.build_design_example()
    model = result['model']
    assert result['method']['plugin_id'] == 'cablesim.cable-geometry'
    assert result['content_sha256'] == 'cbc7fa5465a9c0fcb0cb2e585c09a9ddf9271121b68657348d844e2b5866ef45'
    assert result['counts'] == {'conductor_strands': 37, 'screen_wires': 24, 'armour_wires': 47}
    assert result['provenance']['/name']['kind'] == 'demo'
    assert all(not row['reviewed'] for row in result['provenance'].values())
    assert model['geometry_unit'] == 'm' and model['step_unit'] == 'mm'
    assert model['outer_diameter_m'] == pytest.approx(.0385) and model['length_m'] == pytest.approx(.18)
    assert all(layer['display_mesh']['prototypes'] for layer in model['layers'])
    screen = next(layer for layer in model['layers'] if layer['role'] == 'metallic_screen')
    preview = result['presentation_meshes'][screen['entity']]['prototypes'][0]
    original = screen['display_mesh']['prototypes'][0]
    assert preview['instances'] == original['instances'] and len(preview['instances']) == 24
    assert preview['triangles_u32'] != original['triangles_u32']
    target = tmp_path / 'design-example.step'
    target.write_bytes(model['step_text'].encode('utf-8'))
    assert sha256(target.read_bytes()).hexdigest() == result['step_sha256']
    solids = cq.importers.importStep(str(target)).solids().vals()
    assert len(solids) == result['solid_count'] == 114
    assert all(s.isValid() and s.Volume() > 0 for s in solids)
    bounds = cq.Compound.makeCompound(solids).BoundingBox()
    assert (bounds.xlen, bounds.ylen) == pytest.approx((38.5, 38.5), abs=.01)
    # The specified length is the outer jacket length; the helical wires have a
    # slightly longer compound bounding box after STEP/B-spline conversion.
    jacket_bounds = max((solid.BoundingBox() for solid in solids), key=lambda box: box.xlen)
    assert jacket_bounds.zlen == pytest.approx(180, abs=.01)
