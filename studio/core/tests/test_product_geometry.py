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


def test_sourced_corrugation_builds_a_native_shell_and_step(tmp_path):
    entry = library.get('public.qifan.yjlw03-110kv-800')
    before = deepcopy(entry)
    assert '节距25mm引用' in entry['source']
    assert '不是起帆实测波深/节距' in entry['source']
    result = geometry.build(entry)
    assert entry == before
    model = result['model']
    sheath = next(layer for layer in model['layers'] if layer['role'] == 'metallic_sheath')
    assert sheath['construction']['corrugation_pitch'] == pytest.approx(.025)
    assert sheath['construction']['corrugation_depth'] == pytest.approx(.004)
    assert sheath['thickness_m'] == pytest.approx(.002)
    assert 'OCCT B-spline' in sheath['representation']
    assert sheath['solid_count'] == 1
    assert sheath['display_mesh']['prototypes']
    brep = tmp_path / 'qifan-reference-sheath.brep'
    brep.write_text(sheath['brep_text'], encoding='utf-8')
    recovered = cq.importers.importBrep(str(brep)).val()
    assert recovered.isValid() and len(recovered.Solids()) == 1
    valley, crest = (
        sorted(wire.BoundingBox().xmax for wire in cq.Workplane('XY').newObject([recovered]).section(z).val().Wires())
        for z in (12.5, 25.0)
    )
    assert len(valley) == len(crest) == 2
    assert [crest[i] - valley[i] for i in range(2)] == pytest.approx([4., 4.], abs=.005)
    assert [radii[1] - radii[0] for radii in (valley, crest)] == pytest.approx([2., 2.], abs=.005)
    target = tmp_path / 'qifan-reference.step'
    target.write_text(model['step_text'], encoding='utf-8')
    solids = cq.importers.importStep(str(target)).solids().vals()
    assert len(solids) == sum(layer['solid_count'] for layer in model['layers'])
    assert all(solid.isValid() for solid in solids)


def test_corrugation_without_pitch_is_refused_without_substitute_shape():
    frozen = library.get('public.qifan.yjlw03-110kv-800')
    entry = deepcopy(frozen)
    sheath = next(layer for layer in entry['payload']['cable_type']['cores'][0]['layers'] if layer.get('form') == 'corrugated')
    assert sheath.pop('corrugation_pitch') == pytest.approx(.025)
    with pytest.raises(CoreError, match='corrugation_pitch') as rejected:
        geometry.build(entry)
    assert rejected.value.code == 'CAD_INPUT_UNSUPPORTED'
    assert library.get('public.qifan.yjlw03-110kv-800') == frozen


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
