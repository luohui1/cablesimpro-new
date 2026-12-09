import type { CadLayer, ProductCad } from './cad.ts';

export type ComponentRole = 'conductor' | 'conductor_screen' | 'insulation' | 'insulation_screen' | 'metallic_screen' | 'metallic_sheath' | 'filler' | 'water_blocking' | 'binder' | 'tape' | 'bedding' | 'separator' | 'armour' | 'oversheath';
export type ComponentFamily = 'electrical' | 'polymer' | 'metallic' | 'filling' | 'barrier' | 'mechanical';
export type GeometryCapability = 'solid_round' | 'concentric_layer' | 'profile_offset' | 'helical_wire' | 'helical_tape' | 'two_tape' | 'explicit_profile' | 'corrugated_shell' | 'not_implemented';
export type VerificationState = 'unverified' | 'manufacturer_data' | 'standard_reference' | 'engineer_verified';

export interface ComponentSource {
  kind: 'manufacturer' | 'standard' | 'drawing' | 'measurement' | 'engineer' | 'internal';
  reference: string;
  document_revision: string | null;
  page_or_clause: string | null;
  verified_by: string | null;
}
export interface ComponentDefinition {
  schema_version: 'cablesim.component-definition/1';
  component_id: string;
  version: string;
  name: string;
  family: ComponentFamily;
  semantic_role: ComponentRole;
  geometry_capability: GeometryCapability;
  material_ref: string;
  dimensions_m: Record<string, number>;
  manufacturing: Record<string, string | number | boolean>;
  source: ComponentSource;
  verification: VerificationState;
  notes: string[];
}
export interface ComponentInstance {
  schema_version: 'cablesim.component-instance/1';
  instance_id: string;
  component_id: string;
  component_version: string;
  /** Stable pointer into the pinned cable structure (conductor, layer:n, common:n). */
  source_key: string;
  semantic_role: ComponentRole;
  target: 'core' | 'common';
  core_id: string | null;
  material_ref: string;
  dimensions_m: Record<string, number>;
  manufacturing: Record<string, string | number | boolean>;
  source: ComponentSource;
  definition_digest: string;
}
export interface ComponentCorePosition { core_id: string; x_m: number; z_m: number }
export interface ComponentAssembly {
  schema_version: 'cablesim.component-assembly/1';
  assembly_id: string;
  spec_id: string;
  spec_version: number;
  revision: number;
  source_content_sha256: string;
  source_reference: string;
  construction: 'single_core' | 'three_core' | 'multi_core';
  core_positions: ComponentCorePosition[];
  instances: ComponentInstance[];
  created_at: string;
  created_by: string;
  assembly_sha256: string;
}
export interface ComponentRoleTemplate {
  component_id: string;
  name: string;
  semantic_role: ComponentRole;
  family: ComponentFamily;
  geometry_capability: GeometryCapability;
}
export interface ComponentCatalog { roles: ComponentRoleTemplate[]; definitions: ComponentDefinition[] }
export interface ComponentRegion {
  uid: string;
  entity_uid: string;
  component_instance_id: string;
  component_id: string;
  component_version: string;
  definition_digest: string;
  role: string;
  material_ref: string;
}
export interface ComponentCadLayer extends CadLayer {
  component_uid: string;
  component_instance_id: string;
  component_id: string;
  component_version: string;
  definition_digest: string;
  source_target: { scope: 'core' | 'common'; core_id?: string; role: string };
}
export type ComponentGeometry = Omit<ProductCad, 'model'> & {
  schema: 'cablesim.component-cad/1';
  assembly_id: string;
  assembly_sha256: string;
  model: Omit<ProductCad['model'], 'layers'> & {
    layers: ComponentCadLayer[];
    component_regions: ComponentRegion[];
    assembly_sha256: string;
  };
};
