// The validator reports JSON pointers. Only map paths for controls the workbench actually provides.
const focusFields = {
  cable: '电缆型号', layout: '敷设方式', depth: '埋深与尺寸', soil: '土壤热阻率',
  ambient: '环境温度', load: '负荷电流', system: '电压与频率', sheath: '护套设置', method: '方法参数',
} as const;

export type GivenKey = keyof typeof focusFields;
export type InputSection = GivenKey | 'all';

const byPath = new Map<string, GivenKey>([
  ['/cable/id', 'cable'],
  ['/installation/layout', 'layout'],
  ['/installation/depth_m', 'depth'],
  ['/installation/spacing_m', 'depth'],
  ['/installation/duct/inner_diameter_m', 'depth'],
  ['/installation/duct/outer_diameter_m', 'depth'],
  ['/installation/backfill/width', 'depth'],
  ['/installation/backfill/height', 'depth'],
  ['/installation/backfill/thermal_resistivity', 'depth'],
  ['/installation/bonding', 'sheath'],
  ['/conditions/soil_thermal_resistivity', 'soil'],
  ['/conditions/ambient_temperature_c', 'ambient'],
  ['/conditions/currents_a', 'load'],
  ['/conditions/system_voltage_v', 'system'],
  ['/conditions/frequency_hz', 'system'],
  ['/method/parameters/ks', 'method'],
  ['/method/parameters/kp', 'method'],
  ['/method/parameters/eddy', 'sheath'],
]);

// e.g. /parameters/per_cable_losses and /method/method have no editor here: use the parameters overview instead.
export function inputForPreflightPath(path?: string): GivenKey | undefined {
  return path ? byPath.get(path) ?? (/^\/conditions\/currents_a\/\d+$/.test(path) ? 'load' : undefined) : undefined;
}

export const inputLabel = (input: GivenKey): string => focusFields[input];
export const inputDomId = (input: GivenKey): string => `project-input-${input}`;

export function validateProjectSearch(search: Record<string, unknown>): { run?: string; input?: InputSection; revision?: number } {
  const input = search.input;
  if (input === 'all' || (typeof input === 'string' && Object.hasOwn(focusFields, input))) {
    const rev = typeof search.revision === 'number' ? search.revision : NaN;
    return { input: input as InputSection, ...(Number.isSafeInteger(rev) && rev >= 0 ? { revision: rev } : {}) };
  }
  return typeof search.run === 'string' ? { run: search.run } : {};
}
