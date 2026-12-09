"""Versioned, source-aware cable component definitions and immutable assembly snapshots.

This catalog is a domain contract, not a geometry solver. Geometry support is
reported explicitly so callers cannot mistake a reusable definition for a BRep.
All dimensional fields use SI units.
"""
from __future__ import annotations

from copy import deepcopy
from typing import Literal

from pydantic import Field, field_validator, model_validator

from .base import StrictModel


ComponentRole = Literal[
    "conductor", "conductor_screen", "insulation", "insulation_screen",
    "metallic_screen", "metallic_sheath", "filler", "water_blocking",
    "binder", "tape", "bedding", "separator", "armour", "oversheath",
]
ComponentFamily = Literal[
    "electrical", "polymer", "metallic", "filling", "barrier", "mechanical",
]
GeometryCapability = Literal[
    "solid_round", "concentric_layer", "profile_offset", "helical_wire",
    "helical_tape", "two_tape", "explicit_profile", "not_implemented",
]
VerificationState = Literal["unverified", "manufacturer_data", "standard_reference", "engineer_verified"]


class ComponentSource(StrictModel):
    kind: Literal["manufacturer", "standard", "drawing", "measurement", "engineer", "internal"]
    reference: str = Field(min_length=1, max_length=500)
    document_revision: str | None = Field(default=None, max_length=100)
    page_or_clause: str | None = Field(default=None, max_length=100)
    verified_by: str | None = Field(default=None, max_length=120)


class CableComponentDefinition(StrictModel):
    """Reusable, versioned component template; no implicit physical defaults."""
    schema_version: Literal["cablesim.component-definition/1"] = "cablesim.component-definition/1"
    component_id: str = Field(pattern=r"^component/[a-z0-9][a-z0-9._/-]{1,100}$")
    version: str = Field(pattern=r"^[0-9]+\\.[0-9]+\\.[0-9]+$")
    name: str = Field(min_length=1, max_length=120)
    family: ComponentFamily
    semantic_role: ComponentRole
    geometry_capability: GeometryCapability
    material_ref: str = Field(pattern=r"^material/[A-Za-z0-9._/-]+$")
    dimensions_m: dict[str, float] = Field(default_factory=dict)
    manufacturing: dict[str, str | float | int | bool] = Field(default_factory=dict)
    source: ComponentSource
    verification: VerificationState = "unverified"
    notes: tuple[str, ...] = ()

    @field_validator("dimensions_m")
    @classmethod
    def positive_si_dimensions(cls, values):
        for key, value in values.items():
            if not key or isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 < value < 10:
                raise ValueError(f"dimensions_m.{key} 必须是明确的正 SI 尺寸")
        return values

    @model_validator(mode="after")
    def role_and_geometry(self):
        if self.semantic_role == "conductor" and self.geometry_capability not in ("solid_round", "explicit_profile", "not_implemented"):
            raise ValueError("导体几何能力与语义角色不匹配")
        if self.semantic_role in ("insulation", "conductor_screen", "insulation_screen", "bedding", "separator", "oversheath") and self.geometry_capability not in ("concentric_layer", "profile_offset", "not_implemented"):
            raise ValueError("连续绝缘/聚合物层必须声明连续层几何能力")
        return self


class CableComponentInstance(StrictModel):
    """A pinned use of a component definition inside a cable design."""
    schema_version: Literal["cablesim.component-instance/1"] = "cablesim.component-instance/1"
    instance_id: str = Field(pattern=r"^component-instance/[A-Za-z0-9._/-]+$")
    component_id: str = Field(pattern=r"^component/[a-z0-9][a-z0-9._/-]{1,100}$")
    component_version: str = Field(pattern=r"^[0-9]+\\.[0-9]+\\.[0-9]+$")
    semantic_role: ComponentRole
    target: Literal["core", "common"]
    core_id: str | None = None
    material_ref: str = Field(pattern=r"^material/[A-Za-z0-9._/-]+$")
    dimensions_m: dict[str, float] = Field(default_factory=dict)
    manufacturing: dict[str, str | float | int | bool] = Field(default_factory=dict)
    source: ComponentSource
    definition_digest: str = Field(pattern=r"^[0-9a-f]{64}$")

    @model_validator(mode="after")
    def target_is_explicit(self):
        if (self.target == "core") != (self.core_id is not None):
            raise ValueError("core 组件必须明确 core_id；公共组件不得带 core_id")
        return self


class ComponentRegistry:
    """In-memory registry with immutable version keys and explicit resolution."""
    def __init__(self, definitions=()):
        self._definitions: dict[tuple[str, str], CableComponentDefinition] = {}
        for definition in definitions:
            self.register(definition)

    def register(self, definition: CableComponentDefinition) -> None:
        key = (definition.component_id, definition.version)
        if key in self._definitions:
            raise ValueError(f"组件版本已注册：{key[0]}@{key[1]}")
        self._definitions[key] = definition.model_copy(deep=True)

    def resolve(self, component_id: str, version: str) -> CableComponentDefinition:
        try:
            return self._definitions[(component_id, version)].model_copy(deep=True)
        except KeyError as exc:
            raise KeyError(f"组件版本不存在：{component_id}@{version}") from exc

    def list(self, role: ComponentRole | None = None) -> list[CableComponentDefinition]:
        rows = [value.model_copy(deep=True) for value in self._definitions.values()
                if role is None or value.semantic_role == role]
        return sorted(rows, key=lambda row: (row.semantic_role, row.component_id, row.version))

    def snapshot(self, component_id: str, version: str, *, instance_id: str,
                 target: Literal["core", "common"], core_id: str | None = None,
                 dimensions_m: dict[str, float] | None = None,
                 manufacturing: dict | None = None) -> CableComponentInstance:
        definition = self.resolve(component_id, version)
        import hashlib
        digest = hashlib.sha256(definition.model_dump_json().encode("utf-8")).hexdigest()
        return CableComponentInstance(
            instance_id=instance_id, component_id=definition.component_id,
            component_version=definition.version, semantic_role=definition.semantic_role,
            target=target, core_id=core_id, material_ref=definition.material_ref,
            dimensions_m=deepcopy(dimensions_m if dimensions_m is not None else definition.dimensions_m),
            manufacturing=deepcopy(manufacturing if manufacturing is not None else definition.manufacturing),
            source=definition.source.model_copy(deep=True), definition_digest=digest,
        )


# Seed entries are role templates, not engineering data. No dimensions, material,
# manufacturing settings, or verification are invented; users must supply them.
BUILTIN_COMPONENT_ROLES: tuple[tuple[str, str, ComponentRole, ComponentFamily, GeometryCapability], ...] = (
    ("conductor-round", "圆形导体", "conductor", "electrical", "solid_round"),
    ("conductor-sector", "扇形导体", "conductor", "electrical", "explicit_profile"),
    ("conductor-screen", "导体屏蔽", "conductor_screen", "polymer", "concentric_layer"),
    ("insulation", "绝缘层", "insulation", "polymer", "concentric_layer"),
    ("insulation-screen", "绝缘屏蔽", "insulation_screen", "polymer", "concentric_layer"),
    ("metallic-screen", "金属屏蔽", "metallic_screen", "metallic", "helical_wire"),
    ("metallic-sheath", "金属护套", "metallic_sheath", "metallic", "concentric_layer"),
    ("filler", "填充", "filler", "filling", "profile_offset"),
    ("water-blocking", "阻水层", "water_blocking", "barrier", "not_implemented"),
    ("binder", "包带", "binder", "mechanical", "helical_tape"),
    ("bedding", "内衬层", "bedding", "polymer", "concentric_layer"),
    ("separator", "隔离套", "separator", "polymer", "concentric_layer"),
    ("armour-wire", "钢丝铠装", "armour", "metallic", "helical_wire"),
    ("armour-tape", "钢带铠装", "armour", "metallic", "two_tape"),
    ("oversheath", "外护套", "oversheath", "polymer", "concentric_layer"),
)


def component_role_catalog() -> list[dict[str, str]]:
    """Return capability vocabulary only; these rows are not constructible parts."""
    return [
        {"component_id": f"component/{slug}", "name": name, "semantic_role": role,
         "family": family, "geometry_capability": geometry}
        for slug, name, role, family, geometry in BUILTIN_COMPONENT_ROLES
    ]


def validate_component_assembly(registry: ComponentRegistry, instances: list[CableComponentInstance],
                                *, material_ids: set[str], core_ids: set[str]) -> list[CableComponentInstance]:
    """Resolve and validate a pinned assembly without mutating its source definitions."""
    seen_ids: set[str] = set()
    seen_roles: set[tuple[str, str]] = set()
    validated: list[CableComponentInstance] = []
    for instance in instances:
        if instance.instance_id in seen_ids:
            raise ValueError(f"组件实例 ID 重复：{instance.instance_id}")
        seen_ids.add(instance.instance_id)
        if instance.material_ref not in material_ids:
            raise ValueError(f"{instance.instance_id}.material_ref：材料不存在")
        if instance.target == "core" and instance.core_id not in core_ids:
            raise ValueError(f"{instance.instance_id}.core_id：线芯不存在")
        target = instance.core_id if instance.target == "core" else "common"
        role_key = (target or "common", instance.semantic_role)
        if role_key in seen_roles:
            raise ValueError(f"组件装配重复角色：{role_key[0]}/{role_key[1]}")
        seen_roles.add(role_key)
        definition = registry.resolve(instance.component_id, instance.component_version)
        expected = registry.snapshot(instance.component_id, instance.component_version,
            instance_id=instance.instance_id, target=instance.target, core_id=instance.core_id,
            dimensions_m=instance.dimensions_m, manufacturing=instance.manufacturing)
        if definition.semantic_role != instance.semantic_role or definition.material_ref != instance.material_ref:
            raise ValueError(f"{instance.instance_id}：实例语义或材料与锁定组件版本不一致")
        if expected.definition_digest != instance.definition_digest:
            raise ValueError(f"{instance.instance_id}：组件定义摘要不匹配")
        validated.append(instance.model_copy(deep=True))
    return validated
