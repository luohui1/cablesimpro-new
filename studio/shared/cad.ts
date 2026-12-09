/** Published plugin artifact, never a locally invented model or fallback. */
export interface CadPrototype { positions_f32: string; triangles_u32: string; instances: number[][] }
export interface CadLayer {
  entity: string; role: string; label?: string; material: string; display_color?: number[];
  inner_radius_m: number; outer_radius_m: number; peel_fraction?: number;
  representation?: string;
  solid_count?: number;
  construction?: { form?: string | null; wire_count?: number | null; wire_diameter?: number | null;
    lay_length?: number | null; lay_direction?: string | null; tape_width?: number | null; thickness?: number | null };
  display_mesh: { schema: 'cablesim.display-mesh/1'; unit: 'mm'; byte_order: 'little'; prototypes: CadPrototype[] };
}
export interface ProductCad {
  spec: string; version: number; content_sha256: string; artifact_sha256: string;
  method: { plugin_id: string; plugin_version: string; method_version: string; manifest_sha256: string; request_sha256: string };
  warnings: { code: string; message: string }[];
  environment: Record<string, unknown>;
  model: { schema: 'cablesim.cad-model/1'; axis: '+Z'; step_unit: 'mm'; geometry_unit: 'm'; length_m: number; outer_diameter_m: number;
    layers: CadLayer[]; material_sources?: { id: string; label?: string }[]; step_text: string; display_approximation: string; geometry_approximation: string; input_sha256: string;
    mass_kg_per_km: number | null; quantity_missing_layers: string[] };
}


/** Deliberately not a library model, rating input or published specification. */
export interface CadDesignExample {
  id: string;
  title: string;
  kind: 'design-example';
  subtitle: string;
  source: string;
  limitations: string[];
}

export interface DesignCad extends Omit<ProductCad, 'spec' | 'version'> {
  example: CadDesignExample;
  /** Viewer-only refinement generated from checked BRep; never part of the sealed artifact or STEP. */
  presentation_meshes?: Record<string, CadLayer['display_mesh']>;
  provenance: Record<string, { kind: string; reference: string; reviewed: boolean }>;
  solid_count: number;
  counts: { conductor_strands: number; screen_wires: number; armour_wires: number };
  step_sha256: string;
}

/** A saved product selection, not a statement that its solids have generated. */
export interface CadCoverageEntry {
  spec: string;
  series: string;
  version: number;
  name: string;
  u0_v: number;
  u_v: number | null;
  cores: number;
  source: string;
  status: 'reference_verified' | 'unverified' | 'missing_inputs' | 'unsupported';
  verified_solids?: number;
  reason?: string;
}
