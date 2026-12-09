"""Versioned, source-aware cable component definitions and immutable assembly snapshots.

This catalog is a domain contract, not a geometry solver. Geometry support is
reported explicitly so callers cannot mistake a reusable definition for a BRep.
All dimensional fields use SI units.
"""
from __future__ import annotations

from copy import deepcopy
from hashlib import sha256
import json
from math import isfinite
import re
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
    "helical_tape", "two_tape", "explicit_profile", "corrugated_shell", "not_implemented",
]
VerificationState = Literal["unverified", "manufacturer_data", "standard_reference", "engineer_verified"]


def _normalise_numbers(value):
    if isinstance(value, float) and (value == 0 or value.is_integer()):
        return int(value)
    if isinstance(value, dict):
        return {key: _normalise_numbers(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_normalise_numbers(item) for item in value]
    return value


def _digest(payload) -> str:
    # Match the host's JSON canonicaliser, including integral floats (0.0 -> 0).
    canonical = json.dumps(_normalise_numbers(payload), sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return sha256(canonical.encode("utf-8")).hexdigest()


def component_definition_digest(definition: "CableComponentDefinition") -> str:
    """Stable digest shared by the SDK and host; dictionary insertion order is irrelevant."""
    return _digest(definition.model_dump(mode="json"))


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
    version: str = Field(pattern=r"^[0-9]+\.[0-9]+\.[0-9]+$")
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
        if self.semantic_role == "conductor" and self.geometry_capability not in ("solid_round", "helical_wire", "explicit_profile", "not_implemented"):
            raise ValueError("导体几何能力与语义角色不匹配")
        if self.semantic_role in ("insulation", "conductor_screen", "insulation_screen", "bedding", "separator", "oversheath") and self.geometry_capability not in ("concentric_layer", "profile_offset", "not_implemented"):
            raise ValueError("连续绝缘/聚合物层必须声明连续层几何能力")
        if self.semantic_role == "filler" and self.geometry_capability not in ("profile_offset", "explicit_profile", "not_implemented"):
            raise ValueError("填充层必须声明轮廓偏置、显式轮廓或未实现能力")
        if self.semantic_role == "metallic_sheath" and self.geometry_capability not in ("concentric_layer", "helical_tape", "corrugated_shell", "not_implemented"):
            raise ValueError("金属护套必须声明连续层、螺旋带、真实波纹 BRep 或未实现能力")
        if self.geometry_capability == "corrugated_shell" and self.manufacturing.get("form") != "corrugated":
            raise ValueError("corrugated_shell 必须对应 form=corrugated 的金属护套定义")
        return self


class CableComponentInstance(StrictModel):
    """A pinned use of a component definition inside a cable design."""
    schema_version: Literal["cablesim.component-instance/1"] = "cablesim.component-instance/1"
    instance_id: str = Field(pattern=r"^component-instance/[A-Za-z0-9._/-]+$")
    component_id: str = Field(pattern=r"^component/[a-z0-9][a-z0-9._/-]{1,100}$")
    component_version: str = Field(pattern=r"^[0-9]+\.[0-9]+\.[0-9]+$")
    source_key: str = Field(default="component", min_length=1, max_length=160)
    semantic_role: ComponentRole
    target: Literal["core", "common"]
    core_id: str | None = None
    material_ref: str = Field(pattern=r"^material/[A-Za-z0-9._/-]+$")
    dimensions_m: dict[str, float] = Field(default_factory=dict)
    manufacturing: dict[str, str | float | int | bool] = Field(default_factory=dict)
    source: ComponentSource
    definition_digest: str = Field(pattern=r"^[0-9a-f]{64}$")

    @field_validator("dimensions_m")
    @classmethod
    def positive_instance_dimensions(cls, values):
        for key, value in values.items():
            if not key or isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 < value < 10:
                raise ValueError(f"dimensions_m.{key} 必须是明确的正 SI 尺寸")
        return values

    @field_validator("manufacturing")
    @classmethod
    def finite_manufacturing_values(cls, values):
        for key, value in values.items():
            if isinstance(value, float) and not isfinite(value):
                raise ValueError(f"manufacturing.{key} 必须是有限数值")
        return values

    @model_validator(mode="after")
    def target_is_explicit(self):
        if self.manufacturing.get("form") == "corrugated":
            if self.semantic_role != "metallic_sheath":
                raise ValueError("corrugated 实例只能是 metallic_sheath")
            required = ("thickness", "corrugation_depth", "corrugation_pitch")
            if any(key not in self.dimensions_m for key in required):
                raise ValueError("corrugated 实例必须锁定壁厚、波纹深度和波纹节距")
            depth, pitch = self.dimensions_m["corrugation_depth"], self.dimensions_m["corrugation_pitch"]
            if pitch < .002 or depth > pitch*.5:
                raise ValueError("corrugated 实例的节距至少 2 mm，且峰谷深度不得超过节距一半")
        if (self.target == "core") != (self.core_id is not None):
            raise ValueError("core 组件必须明确 core_id；公共组件不得带 core_id")
        if self.source_key != "component":
            if self.semantic_role == "conductor":
                valid = self.target == "core" and self.source_key == "conductor"
            else:
                prefix = "layer" if self.target == "core" else "common"
                valid = re.fullmatch(prefix + r":[0-9]+", self.source_key) is not None
            if not valid:
                raise ValueError("source_key 必须与组件 target 范围一致")
        return self


class ComponentCorePosition(StrictModel):
    core_id: str = Field(pattern=r"^core/[A-Za-z0-9_-]+$")
    x_m: float = Field(ge=-10, le=10)
    z_m: float = Field(ge=-10, le=10)


class CableComponentAssembly(StrictModel):
    """An immutable component snapshot pinned to one exact product-library version."""
    schema_version: Literal["cablesim.component-assembly/1"] = "cablesim.component-assembly/1"
    assembly_id: str = Field(pattern=r"^assembly/[A-Za-z0-9._/-]+$")
    spec_id: str = Field(min_length=1, max_length=160)
    spec_version: int = Field(ge=1)
    revision: int = Field(ge=1)
    source_content_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    source_reference: str = Field(min_length=1, max_length=4000)
    construction: Literal["single_core", "three_core", "multi_core"]
    core_positions: list[ComponentCorePosition] = Field(min_length=1, max_length=16)
    instances: list[CableComponentInstance] = Field(min_length=1, max_length=128)
    created_at: str = Field(min_length=10, max_length=40)
    created_by: str = Field(min_length=1, max_length=120)
    assembly_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")

    @model_validator(mode="after")
    def snapshot_integrity(self):
        core_ids = [item.core_id for item in self.core_positions]
        if len(set(core_ids)) != len(core_ids):
            raise ValueError("组件装配中的 core_id 不得重复")
        known = set(core_ids)
        if any(item.target == "core" and item.core_id not in known for item in self.instances):
            raise ValueError("组件实例引用了未定位的线芯")
        if component_assembly_digest(self) != self.assembly_sha256:
            raise ValueError("组件装配摘要不匹配；不可静默改写已保存快照")
        return self


def component_assembly_digest(assembly) -> str:
    """Digest an assembly without its self-referential digest field."""
    if isinstance(assembly, CableComponentAssembly):
        payload = assembly.model_dump(mode="json", exclude={"assembly_sha256"})
    else:
        payload = dict(assembly)
        payload.pop("assembly_sha256", None)
    return _digest(payload)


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
                 target: Literal["core", "common"], core_id: str | None = None, source_key: str = "component",
                 dimensions_m: dict[str, float] | None = None,
                 manufacturing: dict | None = None) -> CableComponentInstance:
        definition = self.resolve(component_id, version)
        digest = component_definition_digest(definition)
        return CableComponentInstance(
            instance_id=instance_id, component_id=definition.component_id,
            component_version=definition.version, source_key=source_key, semantic_role=definition.semantic_role,
            target=target, core_id=core_id, material_ref=definition.material_ref,
            dimensions_m=deepcopy(dimensions_m if dimensions_m is not None else definition.dimensions_m),
            manufacturing=deepcopy(manufacturing if manufacturing is not None else definition.manufacturing),
            source=definition.source.model_copy(deep=True), definition_digest=digest,
        )


# Seed entries are role templates, not engineering data. No dimensions, material,
# manufacturing settings, or verification are invented; users must supply them.
BUILTIN_COMPONENT_ROLES: tuple[tuple[str, str, ComponentRole, ComponentFamily, GeometryCapability], ...] = (
    ("conductor-round", "实心圆导体", "conductor", "electrical", "solid_round"),
    ("conductor-stranded", "圆绞导体", "conductor", "electrical", "helical_wire"),
    ("conductor-sector", "扇形导体", "conductor", "electrical", "explicit_profile"),
    ("conductor-hollow", "中空导体（未开放）", "conductor", "electrical", "not_implemented"),
    ("conductor-screen", "导体屏蔽", "conductor_screen", "polymer", "concentric_layer"),
    ("insulation", "绝缘层", "insulation", "polymer", "concentric_layer"),
    ("insulation-screen", "绝缘屏蔽", "insulation_screen", "polymer", "concentric_layer"),
    ("metallic-screen", "金属屏蔽", "metallic_screen", "metallic", "helical_wire"),
    ("metallic-sheath", "金属护套", "metallic_sheath", "metallic", "concentric_layer"),
    ("corrugated-sheath", "波纹金属护套（周期 BRep）", "metallic_sheath", "metallic", "corrugated_shell"),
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
    seen_sources: set[tuple[str, str, str]] = set()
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
        # Legacy snapshots without an explicit index distinguish layers by role.
        identity = instance.semantic_role if instance.source_key == "component" else instance.source_key
        source_key = (instance.target, target or "common", identity)
        if source_key in seen_sources:
            raise ValueError(f"组件装配重复 source_key：{source_key[0]}/{source_key[1]}/{source_key[2]}")
        seen_sources.add(source_key)
        definition = registry.resolve(instance.component_id, instance.component_version)
        expected = registry.snapshot(instance.component_id, instance.component_version,
            instance_id=instance.instance_id, target=instance.target, core_id=instance.core_id, source_key=instance.source_key,
            dimensions_m=instance.dimensions_m, manufacturing=instance.manufacturing)
        if definition.semantic_role != instance.semantic_role or definition.material_ref != instance.material_ref or definition.source != instance.source:
            raise ValueError(f"{instance.instance_id}：实例语义、材料或来源与锁定组件版本不一致")
        if expected.definition_digest != instance.definition_digest:
            raise ValueError(f"{instance.instance_id}：组件定义摘要不匹配")
        validated.append(instance.model_copy(deep=True))
    return validated
