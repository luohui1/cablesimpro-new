export type LvInstallation = 'air' | 'direct_burial' | 'buried_duct';

export interface LvReferenceConditions {
  installation: LvInstallation;
  ambient_c: number;
  max_conductor_temperature_c: number;
  loaded_conductors: number;
  circuit_count: number;
  depth_m?: number;
  soil_thermal_resistivity_k_m_w?: number;
}

export interface LvReferenceProduct {
  product_id: string;
  designation: string;
  manufacturer: string;
  manufacturer_part_number: string;
  loaded_area_mm2: number;
  protective_area_mm2: number;
  voltage_u0_v: number;
  voltage_u_v: number;
  catalogue_url: string;
  configurations: { label: string; conditions: LvReferenceConditions }[];
}

export interface LvReferenceResult {
  method_id: string;
  method_title: string;
  method_version: string;
  evidence_grade: string;
  product: LvReferenceProduct;
  conditions: LvReferenceConditions;
  ampacity_a: number;
  source: {
    kind: 'manufacturer_catalogue';
    url: string;
    supplier: string;
    part_number: string;
    field: string;
    conditions_section: string;
    standard_as_cited_by_manufacturer: string;
  };
  limitations: string[];
}

export interface LvReferenceRecord {
  schema: 'cablesim.studio.lv-reference/1';
  id: string;
  created: string;
  digest: string;
  result: LvReferenceResult;
}

export const LV_INSTALLATION: Record<LvInstallation, string> = {
  air: '空气明敷', direct_burial: '直接埋地', buried_duct: '地下穿管',
};

export function lvConditionRows(c: LvReferenceConditions): [string, string][] {
  const rows: [string, string][] = [
    ['敷设', LV_INSTALLATION[c.installation]],
    [c.installation === 'air' ? '空气温度' : '土壤温度', `${c.ambient_c} °C`],
    ['导体长期温限', `${c.max_conductor_temperature_c} °C`],
    ['负载导体', `${c.loaded_conductors} 根`],
    ['回路', `${c.circuit_count} 回`],
  ];
  if (c.depth_m !== undefined) rows.push(['埋设深度（目录口径）', `${c.depth_m} m`]);
  if (c.soil_thermal_resistivity_k_m_w !== undefined) rows.push(['土壤热阻率', `${c.soil_thermal_resistivity_k_m_w} K·m/W`]);
  return rows;
}
