// Accept explicitly supported legacy and current CableSim export containers, not arbitrary nested data.
const key = 'x-cablesim.emergency-input';
const limit = 5 * 1024 * 1024;
const numbers = ['reference_current_a', 'initial_current_a', 'initial_to_reference_resistance_ratio', 'steady_joule_rise_k'] as const;
const texts = ['circuit_id', 'response_source', 'source'] as const;
type Point = { time_s: number; rise_k: number };
type FemArtifact = Record<(typeof numbers)[number], number> & Record<(typeof texts)[number], string> & {
  rated_response: Point[];
  periodic_response: Point[];
  overload_current_a?: number;
};

const object = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function parseFemRatingImport(text: string, mode: 'periodic' | 'emergency'): FemArtifact {
  const root = object(JSON.parse(text.replace(/^\uFEFF/, '')));
  const value = object(root?.[key] ?? root?.emergency_input ?? object(root?.artifacts)?.[key] ?? root);
  if (value?.schema_version !== 'cablesim.iec60853-emergency/1' || value.scope !== 'thermally_isolated_circuit') {
    throw new Error('工件版本或回路范围不匹配，请导出单回路 FEM 热响应 JSON。');
  }
  if (numbers.some(name => !finite(value[name]))
      || texts.some(name => typeof value[name] !== 'string' || !value[name].trim())) {
    throw new Error('FEM 工件缺少有效的参考电流、初始状态、稳态温升或来源字段。');
  }
  const reference = value.reference_current_a as number;
  const initial = value.initial_current_a as number;
  const ratio = value.initial_to_reference_resistance_ratio as number;
  if (reference <= 0 || initial < 0 || ratio <= 0 || ratio > 1 || (initial / reference) ** 2 * ratio >= 1
      || (value.overload_current_a != null && (!finite(value.overload_current_a) || value.overload_current_a <= 0))) {
    throw new Error('FEM 工件的参考电流、初始电流、电阻比或待校核电流超出适用范围。');
  }
  const raw: unknown = value.rated_response;
  if (!Array.isArray(raw) || !raw.every(row => {
    const point = object(row);
    return finite(point?.time_s) && finite(point?.rise_k);
  })) throw new Error('FEM 工件缺少有效的额定阶跃响应节点。');
  const parsed = raw as Point[];
  const rated = parsed[0]?.time_s === 0 && parsed[0]?.rise_k === 0 ? parsed.slice(1) : parsed;
  const steady = value.steady_joule_rise_k as number;
  if (steady <= 0 || !rated.length || rated.some((point, i) =>
    point.time_s <= 0 || point.rise_k <= 0 || point.rise_k > steady
    || (i > 0 && (point.time_s <= rated[i - 1].time_s || point.rise_k < rated[i - 1].rise_k)))) {
    throw new Error('FEM 阶跃响应无效：时间须递增，温升须为正、不下降且不超过稳态温升。');
  }
  if (mode === 'periodic' && Math.abs(rated.at(-1)!.rise_k - steady) > 1e-6 * Math.max(steady, 1)) {
    throw new Error('FEM 响应末点尚未达到声明稳态温升；周期计算不外推未观测的响应。');
  }
  return {
    circuit_id: value.circuit_id as string, reference_current_a: value.reference_current_a as number,
    initial_current_a: value.initial_current_a as number,
    initial_to_reference_resistance_ratio: value.initial_to_reference_resistance_ratio as number,
    steady_joule_rise_k: steady, response_source: value.response_source as string, source: value.source as string,
    rated_response: rated, periodic_response: [{ time_s: 0, rise_k: 0 }, ...rated],
    overload_current_a: finite(value.overload_current_a) ? value.overload_current_a : undefined,
  };
}

export async function readFemRatingFile(file: Blob): Promise<string> {
  if (file.size > limit) throw new Error('FEM JSON 文件不能超过 5 MiB。');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}
