"""Fast contract checks for version-pinned cable component definitions."""
import pytest
from cablesim_sdk.components import (
    CableComponentDefinition, ComponentRegistry, component_role_catalog, validate_component_assembly,
)


def definition(version="1.0.0", material="material/cu"):
    return CableComponentDefinition(
        component_id="component/conductor-round", version=version, name="圆铜导体",
        family="electrical", semantic_role="conductor", geometry_capability="solid_round",
        material_ref=material, source={"kind":"engineer","reference":"图纸 DWG-01"},
    )


def test_role_catalog_is_vocabulary_not_fake_physical_data():
    rows = component_role_catalog()
    assert len(rows) >= 15
    assert {row["semantic_role"] for row in rows} >= {"conductor", "insulation", "armour", "oversheath"}
    assert all("dimensions_m" not in row and "material_ref" not in row for row in rows)


def test_registry_pins_definition_version_and_snapshot_digest():
    registry = ComponentRegistry([definition()])
    snapshot = registry.snapshot("component/conductor-round", "1.0.0",
        instance_id="component-instance/core-1/conductor", target="core", core_id="core/1", source_key="layer:2",
        dimensions_m={"diameter": .018})
    registry.register(definition("1.1.0", "material/cu"))
    assert snapshot.component_version == "1.0.0"
    assert snapshot.source_key == "layer:2"
    assert snapshot.dimensions_m["diameter"] == .018
    assert registry.resolve("component/conductor-round", "1.0.0").version == "1.0.0"
    assert len(snapshot.definition_digest) == 64


def test_registry_rejects_duplicate_versions_and_missing_versions():
    registry = ComponentRegistry([definition()])
    with pytest.raises(ValueError, match="已注册"):
        registry.register(definition())
    with pytest.raises(KeyError, match="版本不存在"):
        registry.resolve("component/conductor-round", "9.9.9")


def test_component_requires_explicit_material_and_valid_role_geometry():
    with pytest.raises(ValueError):
        CableComponentDefinition(
            component_id="component/conductor-round", version="not-a-version", name="圆铜导体",
            family="electrical", semantic_role="conductor", geometry_capability="solid_round",
            material_ref="material/cu", source={"kind":"engineer","reference":"图纸"},
        )
    with pytest.raises(ValueError, match="几何能力"):
        CableComponentDefinition(
            component_id="component/insulation", version="1.0.0", name="绝缘",
            family="polymer", semantic_role="insulation", geometry_capability="helical_wire",
            material_ref="material/xlpe", source={"kind":"standard","reference":"GB/T"},
        )


def test_dimensions_are_positive_si_values_and_core_target_is_explicit():
    with pytest.raises(ValueError, match="正 SI"):
        CableComponentDefinition(
            component_id="component/insulation", version="1.0.0", name="绝缘",
            family="polymer", semantic_role="insulation", geometry_capability="concentric_layer",
            material_ref="material/xlpe", dimensions_m={"thickness":0},
            source={"kind":"engineer","reference":"drawing"},
        )


def test_assembly_resolves_material_and_core_references_without_mutating_snapshot():
    registry = ComponentRegistry([definition()])
    instance = registry.snapshot("component/conductor-round", "1.0.0",
        instance_id="component-instance/core-1/conductor", target="core", core_id="core/1")
    result = validate_component_assembly(registry, [instance],
        material_ids={"material/cu"}, core_ids={"core/1"})
    assert result[0].definition_digest == instance.definition_digest
    with pytest.raises(ValueError, match="材料不存在"):
        validate_component_assembly(registry, [instance],
            material_ids=set(), core_ids={"core/1"})
    with pytest.raises(ValueError, match="线芯不存在"):
        validate_component_assembly(registry, [instance],
            material_ids={"material/cu"}, core_ids=set())


def test_stranded_conductor_geometry_capability_is_explicitly_supported_by_contract():
    item = CableComponentDefinition(
        component_id="component/conductor-stranded", version="1.0.0", name="圆绞铜导体",
        family="electrical", semantic_role="conductor", geometry_capability="helical_wire",
        material_ref="material/cu", source={"kind":"engineer","reference":"图纸 DWG-02"},
    )
    assert item.geometry_capability == "helical_wire"


def test_definition_digest_is_canonical_and_instance_source_is_pinned():
    from cablesim_sdk.components import component_definition_digest
    item = definition()
    reordered = item.model_copy(update={"dimensions_m": {"diameter": .018, "thickness": .001}})
    reordered2 = item.model_copy(update={"dimensions_m": {"thickness": .001, "diameter": .018}})
    assert component_definition_digest(reordered) == component_definition_digest(reordered2)
    registry = ComponentRegistry([item])
    instance = registry.snapshot("component/conductor-round", "1.0.0",
        instance_id="component-instance/core-1/conductor", target="core", core_id="core/1")
    tampered = instance.model_copy(update={"source": {"kind":"engineer","reference":"另一个来源"}})
    with pytest.raises(ValueError, match="来源"):
        validate_component_assembly(registry, [tampered], material_ids={"material/cu"}, core_ids={"core/1"})


def test_component_assembly_snapshot_digest_and_version_binding():
    from cablesim_sdk.components import CableComponentAssembly, component_assembly_digest
    registry = ComponentRegistry([definition()])
    instance = registry.snapshot("component/conductor-round", "1.0.0",
        instance_id="component-instance/core-1/conductor", target="core", core_id="core/1",
        dimensions_m={"diameter": .018})
    payload = {
        "schema_version": "cablesim.component-assembly/1",
        "assembly_id": "assembly/system-demo-1-1", "spec_id": "system.demo", "spec_version": 1,
        "revision": 1, "source_content_sha256": "a" * 64,
        "source_reference": "演示结构来源：工程师录入", "construction": "single_core",
        "core_positions": [{"core_id": "core/1", "x_m": 0.0, "z_m": 0.0}],
        "instances": [instance.model_dump(mode="json")],
        "created_at": "2026-12-09T00:00:00Z", "created_by": "test",
    }
    payload["assembly_sha256"] = component_assembly_digest(payload)
    assembly = CableComponentAssembly.model_validate(payload)
    assert assembly.assembly_sha256 == payload["assembly_sha256"]
    tampered = dict(payload, source_reference="未经版本化的来源改写")
    with pytest.raises(ValueError, match="摘要不匹配"):
        CableComponentAssembly.model_validate(tampered)


def test_component_contracts_are_exported_from_sdk_root():
    from cablesim_sdk import ComponentRegistry as PublicRegistry
    from cablesim_sdk import CableComponentDefinition as PublicDefinition
    assert PublicRegistry is ComponentRegistry
    assert PublicDefinition is CableComponentDefinition


def test_assembly_allows_repeated_semantic_roles_at_distinct_source_layers():
    registry = ComponentRegistry([definition()])
    first = registry.snapshot("component/conductor-round", "1.0.0",
        instance_id="component-instance/core-1/insulation-1", target="core", core_id="core/1", source_key="layer:0")
    second = registry.snapshot("component/conductor-round", "1.0.0",
        instance_id="component-instance/core-1/insulation-2", target="core", core_id="core/1", source_key="layer:1")
    result = validate_component_assembly(registry, [first, second],
        material_ids={"material/cu"}, core_ids={"core/1"})
    assert len(result) == 2
    assert {item.source_key for item in result} == {"layer:0", "layer:1"}



def test_corrugated_sheath_component_capability_pins_manufacturing_dimensions():
    definition = CableComponentDefinition(
        component_id="component/corrugated-sheath", version="1.0.0", name="波纹铝护套",
        family="metallic", semantic_role="metallic_sheath", geometry_capability="corrugated_shell",
        material_ref="material/al", manufacturing={"form": "corrugated"},
        source={"kind": "drawing", "reference": "DWG-CORR-01"},
    )
    registry = ComponentRegistry([definition])
    instance = registry.snapshot(
        "component/corrugated-sheath", "1.0.0",
        instance_id="component-instance/common/sheath", target="common", source_key="common:1",
        dimensions_m={"thickness": .001, "corrugation_depth": .001, "corrugation_pitch": .008},
        manufacturing={"form": "corrugated"},
    )
    assert instance.dimensions_m["corrugation_pitch"] == .008
    invalid = instance.model_copy(update={"dimensions_m": {
        "thickness": .001, "corrugation_depth": .005, "corrugation_pitch": .008,
    }})
    with pytest.raises(ValueError, match="节距"):
        invalid.__class__.model_validate(invalid.model_dump(mode="json"))


def test_corrugated_sheath_component_capability_pins_manufacturing_dimensions():
    definition = CableComponentDefinition(
        component_id="component/corrugated-sheath", version="1.0.0", name="波纹铝护套",
        family="metallic", semantic_role="metallic_sheath", geometry_capability="corrugated_shell",
        material_ref="material/al", manufacturing={"form": "corrugated"},
        source={"kind": "drawing", "reference": "DWG-CORR-01"},
    )
    registry = ComponentRegistry([definition])
    instance = registry.snapshot(
        "component/corrugated-sheath", "1.0.0",
        instance_id="component-instance/common/sheath", target="common", source_key="common:1",
        dimensions_m={"thickness": .001, "corrugation_depth": .001, "corrugation_pitch": .008},
        manufacturing={"form": "corrugated"},
    )
    assert instance.dimensions_m["corrugation_pitch"] == .008
    invalid = instance.model_copy(update={"dimensions_m": {
        "thickness": .001, "corrugation_depth": .005, "corrugation_pitch": .008,
    }})
    with pytest.raises(ValueError, match="节距"):
        invalid.__class__.model_validate(invalid.model_dump(mode="json"))
