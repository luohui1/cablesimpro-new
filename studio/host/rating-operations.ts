// Operations of the rating workbench that only a person's screen needs: the starting point of a new project. They have no
// agent tool name, so the agent's tool set is the one it had.
import { arr, bool, num, obj, oneOf, opt, str } from '@earendil-works/pi-schema';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { StudioError } from './core.ts';
import type { RatingStart } from '../shared/rating-types.ts';
import type { Conditions, Installation } from '../shared/types.ts';
import type { Operation, Studio } from './operations.ts';


type AirRatingRecord = {
  schema: 'cablesim.studio.air-rating-run/1';
  id: string; created: string; model: Record<string, unknown>;
  run: Record<string, unknown>; case: Record<string, any>;
  document: Record<string, unknown>; parameters: Record<string, unknown>;
  conditions: Record<string, unknown>; result: Record<string, any>;
};
const airRoot = (home: string) => join(home, 'air-ratings');
function listAirRatings(home: string): AirRatingRecord[] {
  const root = airRoot(home);
  if (!existsSync(root)) return [];
  return readdirSync(root).filter(name => /^air-[a-f0-9]{8}\.json$/.test(name)).flatMap(name => {
    try {
      const value = JSON.parse(readFileSync(join(root, name), 'utf-8')) as AirRatingRecord;
      return value.schema === 'cablesim.studio.air-rating-run/1' && value.id === name.slice(0, -5) ? [value] : [];
    } catch { return []; }
  }).sort((a, b) => b.created.localeCompare(a.created));
}
function saveAirRating(home: string, record: Omit<AirRatingRecord, 'id' | 'created'>): AirRatingRecord {
  const root = airRoot(home); mkdirSync(root, { recursive: true });
  let id = '';
  do { id = 'air-' + randomBytes(4).toString('hex'); } while (existsSync(join(root, id + '.json')));
  const saved: AirRatingRecord = { ...record, id, created: new Date().toISOString() };
  const path = join(root, id + '.json'), staging = path + '.' + randomBytes(4).toString('hex') + '.part';
  writeFileSync(staging, JSON.stringify(saved, null, 2) + '\n', 'utf-8');
  renameSync(staging, path);
  return saved;
}


type PeriodicRatingRecord = {
  schema: 'cablesim.studio.periodic-rating-run/1';
  id: string; created: string;
  run: Record<string, unknown>; case: Record<string, any>;
  input: Record<string, unknown>; result: Record<string, any>;
  assessment?: { ambient_temperature_c: number; conductor_limit_c: number; source: string };
};
const periodicRoot = (home: string) => join(home, 'periodic-ratings');
function listPeriodicRatings(home: string): PeriodicRatingRecord[] {
  const root = periodicRoot(home);
  if (!existsSync(root)) return [];
  return readdirSync(root).filter(name => /^periodic-[a-f0-9]{8}\.json$/.test(name)).flatMap(name => {
    try {
      const value = JSON.parse(readFileSync(join(root, name), 'utf-8')) as PeriodicRatingRecord;
      return value.schema === 'cablesim.studio.periodic-rating-run/1' && value.id === name.slice(0, -5) ? [value] : [];
    } catch { return []; }
  }).sort((a, b) => b.created.localeCompare(a.created));
}
function savePeriodicRating(home: string, record: Omit<PeriodicRatingRecord, 'id' | 'created'>): PeriodicRatingRecord {
  const root = periodicRoot(home); mkdirSync(root, { recursive: true });
  let id = '';
  do { id = 'periodic-' + randomBytes(4).toString('hex'); } while (existsSync(join(root, id + '.json')));
  const saved: PeriodicRatingRecord = { ...record, id, created: new Date().toISOString() };
  const path = join(root, id + '.json'), staging = path + '.' + randomBytes(4).toString('hex') + '.part';
  writeFileSync(staging, JSON.stringify(saved, null, 2) + '\n', 'utf-8');
  renameSync(staging, path);
  return saved;
}

type EmergencyRatingRecord = {
  schema: 'cablesim.studio.emergency-rating-run/1';
  id: string; created: string;
  run: Record<string, unknown>; case: Record<string, any>;
  input: Record<string, unknown>; result: Record<string, any>;
};
const emergencyRoot = (home: string) => join(home, 'emergency-ratings');
function listEmergencyRatings(home: string): EmergencyRatingRecord[] {
  const root = emergencyRoot(home);
  if (!existsSync(root)) return [];
  return readdirSync(root).filter(name => /^emergency-[a-f0-9]{8}\.json$/.test(name)).flatMap(name => {
    try {
      const value = JSON.parse(readFileSync(join(root, name), 'utf-8')) as EmergencyRatingRecord;
      return value.schema === 'cablesim.studio.emergency-rating-run/1' && value.id === name.slice(0, -5) ? [value] : [];
    } catch { return []; }
  }).sort((a, b) => b.created.localeCompare(a.created));
}
function saveEmergencyRating(home: string, record: Omit<EmergencyRatingRecord, 'id' | 'created'>): EmergencyRatingRecord {
  const root = emergencyRoot(home); mkdirSync(root, { recursive: true });
  let id = '';
  do { id = 'emergency-' + randomBytes(4).toString('hex'); } while (existsSync(join(root, id + '.json')));
  const saved: EmergencyRatingRecord = { ...record, id, created: new Date().toISOString() };
  const path = join(root, id + '.json'), staging = path + '.' + randomBytes(4).toString('hex') + '.part';
  writeFileSync(staging, JSON.stringify(saved, null, 2) + '\n', 'utf-8');
  renameSync(staging, path);
  return saved;
}

export function ratingOperations(studio: Studio): Operation[] {
  return [
    { id: 'rating.start', title: '新建工程的起点', kind: 'read', parameters: obj({ model_id: str({ description: '型号库标识' }) }),
      description: '一个型号新建工程时的起点：它的芯数允许的敷设方式，以及方法从哪组敷设和工况起步。',
      execute: async (params: { model_id: string }): Promise<RatingStart> => {
        const cable = studio.library.ratingEntry(params.model_id);
        const defaults = await studio.core.call<{ installation: Installation; conditions: Conditions }>('cable.defaults', { cable });
        return { model: { id: cable.id, name: cable.name, construction: cable.summary.construction },
          layouts: await studio.layouts(cable.summary.construction), ...defaults };
      } },

    { id: 'air-rating.list', title: '空气敷设计算记录', kind: 'read', parameters: obj({}),
      description: '列出本机保存的 IEC 60287 自由空气敷设计算记录。每条记录包含型号版本、输入摘要、插件版本和完整计算工件。',
      execute: async (): Promise<AirRatingRecord[]> => listAirRatings(studio.home) },
    { id: 'air-rating.run', title: '运行空气敷设 IEC 60287 计算', kind: 'run',
      parameters: obj({
        model_id: str({ description: '型号库中的单芯电缆型号标识' }),
        expected_model_sha256: opt(str({ pattern: '^[a-f0-9]{64}$', description: '重算时要求的历史型号内容摘要' })),
        ambient_temperature_c: num({ minimum: -20, maximum: 80, description: '空气环境温度，°C' }),
        current_a: num({ minimum: 0, description: '保存负荷电流，A' }),
        frequency_hz: num({ exclusiveMinimum: 0, maximum: 1000, description: '系统频率，Hz' }),
        bonding: oneOf(['both_ends', 'single_point'], { description: '护套接地方式' }),
        ks: num({ exclusiveMinimum: 0, maximum: 1, description: '集肤效应系数，须有来源' }),
        kp: num({ exclusiveMinimum: 0, maximum: 1, description: '邻近效应系数，须有来源' }),
        eddy: oneOf(['ignored', 'trefoil'], { description: '护套涡流模型' }),
        air_support: oneOf(['ladder_cleats'], { description: 'IEC 表3非连续梯架/夹具支承方式' }),
        wall_clearance_m: num({ exclusiveMinimum: 0, description: '梯架/夹具至相邻墙面的净距，m；不得小于0.5D*e' }),
        direct_solar: bool({ description: '是否直接暴露于日照' }),
        solar_surface_material: opt(oneOf(['bitumen_jute', 'cr', 'pvc', 'pe', 'other'])),
        solar_absorption_coefficient: opt(num({ minimum: 0, maximum: 1 })),
        solar_absorption_source: opt(str({ minLength: 1, maxLength: 500 })),
        solar_irradiance_w_m2: opt(num({ exclusiveMinimum: 0, maximum: 2000 })),
        source: str({ minLength: 1, maxLength: 1000, description: '电气参数、敷设几何和环境数据来源' }),
      }),
      description: '使用型号库的已保存电缆结构，按 IEC 60287-1-1/2-1:2023 自由空气热边界运行真实插件。仅允许三根等负荷单芯电缆接触品字形、IEC 表3 条件3梯架/夹具且墙面净距≥0.5D*e。计算结果不可修改。',
      execute: async (params: {
        model_id: string; expected_model_sha256?: string; ambient_temperature_c: number; current_a: number; frequency_hz: number;
        bonding: 'both_ends' | 'single_point'; ks: number; kp: number; eddy: 'ignored' | 'trefoil';
        air_support: 'ladder_cleats'; wall_clearance_m: number; direct_solar: boolean;
        solar_surface_material?: 'bitumen_jute' | 'cr' | 'pvc' | 'pe' | 'other';
        solar_absorption_coefficient?: number; solar_absorption_source?: string;
        solar_irradiance_w_m2?: number; source: string;
      }): Promise<AirRatingRecord> => {
        const cable = studio.library.ratingEntry(params.model_id);
        if (params.expected_model_sha256 && cable.content_sha256 !== params.expected_model_sha256) {
          throw new StudioError({ code: 'AIR_RATING_MODEL_VERSION_CHANGED', message: '当前型号与历史记录的内容摘要不一致；请以当前型号重新计算基准工况。' }, 409);
        }
        const computed = await studio.core.call<any>('air-rating.run', {
          cable, ambient_temperature_c: params.ambient_temperature_c, current_a: params.current_a,
          frequency_hz: params.frequency_hz, bonding: params.bonding, ks: params.ks, kp: params.kp,
          eddy: params.eddy, air_support: params.air_support, wall_clearance_m: params.wall_clearance_m, direct_solar: params.direct_solar,
          solar_surface_material: params.solar_surface_material,
          solar_absorption_coefficient: params.solar_absorption_coefficient,
          solar_absorption_source: params.solar_absorption_source,
          solar_irradiance_w_m2: params.solar_irradiance_w_m2, source: params.source,
        });
        if (computed.case?.status !== 'succeeded') {
          const error = computed.case?.error ?? { code: 'AIR_RATING_FAILED', message: '空气敷设计算未成功；未保存结果。' };
          throw new StudioError({ code: error.code ?? 'AIR_RATING_FAILED', message: error.message ?? '空气敷设计算失败。', ...(error.path ? { path: error.path } : {}) }, 422);
        }
        const result = computed.case.artifacts?.['x-cablesim.iec60287-air-rating'];
        if (!result || !Number.isFinite(result.rating?.ampacity_a)) {
          throw new StudioError({ code: 'AIR_RATING_ARTIFACT_MISSING', message: '插件未返回有效的空气载流量工件；未保存结果。' }, 500);
        }
        return saveAirRating(studio.home, {
          schema: 'cablesim.studio.air-rating-run/1', model: computed.model, run: computed.run,
          case: computed.case, document: computed.document, parameters: computed.parameters,
          conditions: computed.conditions, result,
        });
      } },

    { id: 'periodic-rating.list', title: '周期负荷计算记录', kind: 'read', parameters: obj({}),
      description: '列出本机保存的 IEC 60853 周期温升计算记录。记录保留输入阶跃响应、周期负荷、插件运行和完整工件。',
      execute: async (): Promise<PeriodicRatingRecord[]> => listPeriodicRatings(studio.home) },
    { id: 'periodic-rating.run', title: '运行 IEC 60853 周期负荷温升计算', kind: 'run',
      parameters: obj({
        circuit_id: str({ minLength: 1, maxLength: 128, description: '保存工程中的回路标识' }),
        reference_current_a: num({ exclusiveMinimum: 0, description: '生成单位阶跃响应时的参考电流，A' }),
        initial_current_a: num({ minimum: 0, description: '周期开始前的初始稳态电流，A' }),
        initial_to_reference_resistance_ratio: num({ exclusiveMinimum: 0, maximum: 1, description: '初始温度电阻与参考温度电阻之比' }),
        steady_joule_rise_k: num({ exclusiveMinimum: 0, description: '参考电流对应的稳态焦耳温升，K' }),
        rated_response: arr(obj({
          time_s: num({ minimum: 0, description: '响应时间，s' }),
          rise_k: num({ minimum: 0, description: '相对初始环境的温升，K' }),
        }), { minItems: 2, maxItems: 2000 }),
        load_cycle: arr(obj({
          duration_s: num({ exclusiveMinimum: 0, description: '周期内该段持续时间，s' }),
          current_a: num({ minimum: 0, description: '该段有效值电流，A' }),
        }), { minItems: 1, maxItems: 100 }),
        response_source: str({ minLength: 1, maxLength: 1000, description: '阶跃响应的计算、试验或厂家资料来源' }),
        source: str({ minLength: 1, maxLength: 1000, description: '回路、参考电流、材料电阻比和负荷周期的来源' }),
        ambient_temperature_c: num({ minimum: -20, maximum: 80, description: '阶跃响应基准环境温度，°C；用于周期峰值绝对温度评估，不参与插件温升计算' }),
        conductor_limit_c: num({ exclusiveMinimum: -20, maximum: 250, description: '电缆导体允许温度上限，°C；须与型号和绝缘材料一致' }),
        temperature_limit_source: str({ minLength: 1, maxLength: 1000, description: '导体温限的型号、标准或项目来源' }),
      }),
      description: '对用户提供且可追溯的单位阶跃温升响应进行周期线性叠加，输出周期稳态峰值和分段峰值。响应必须从(0 s, 0 K)开始并达到声明稳态温升；不自动生成热网络，不输出周期载流量或过负荷许可。',
      execute: async (params: {
        circuit_id: string; reference_current_a: number; initial_current_a: number;
        initial_to_reference_resistance_ratio: number; steady_joule_rise_k: number;
        rated_response: { time_s: number; rise_k: number }[];
        load_cycle: { duration_s: number; current_a: number }[];
        response_source: string; source: string;
        ambient_temperature_c: number; conductor_limit_c: number; temperature_limit_source: string;
      }): Promise<PeriodicRatingRecord> => {
        if (!Number.isFinite(params.ambient_temperature_c) || params.ambient_temperature_c < -20 || params.ambient_temperature_c > 80
            || !Number.isFinite(params.conductor_limit_c) || params.conductor_limit_c <= params.ambient_temperature_c
            || params.conductor_limit_c > 250 || !params.temperature_limit_source.trim()) {
          throw new StudioError({ code: 'PERIODIC_TEMPERATURE_LIMIT_INVALID', message: '环境温度、导体温限或温限来源无效；必须满足环境温度低于导体温限并提供可追溯来源。' }, 422);
        }
        const { ambient_temperature_c, conductor_limit_c, temperature_limit_source, ...calculation } = params;
        const input = {
          schema_version: 'cablesim.iec60853-periodic/1', ...calculation,
          scope: 'thermally_isolated_circuit',
          rated_response: params.rated_response.map(row => ({ ...row })),
          load_cycle: params.load_cycle.map(row => ({ ...row })),
          response_source: params.response_source.trim(), source: params.source.trim(),
        };
        const computed = await studio.core.call<any>('periodic-rating.run', { input });
        if (computed.case?.status !== 'succeeded') {
          const error = computed.case?.error ?? { code: 'PERIODIC_RATING_FAILED', message: '周期响应计算失败；未保存结果。' };
          throw new StudioError({ code: error.code ?? 'PERIODIC_RATING_FAILED', message: error.message ?? '周期响应计算失败。', ...(error.path ? { path: error.path } : {}) }, 422);
        }
        const curve = computed.result?.cycle_temperature_curve;
        const period = computed.result?.period_s;
        const boundaryGap = computed.result?.cycle_boundary_difference_k;
        const segmentPeaks = computed.result?.segment_peaks;
        const expectedPeriod = params.load_cycle.reduce((sum, row) => sum + row.duration_s, 0);
        const temperatureTolerance = 1e-7 * Math.max(params.steady_joule_rise_k, 1);
        const curvePeak = Array.isArray(curve) && curve.length
          ? Math.max(...curve.map((row: any) => row?.temperature_rise_k)) : Number.NaN;
        const measuredBoundaryGap = Array.isArray(curve) && curve.length >= 2
          ? Math.abs(curve[0]?.temperature_rise_k - curve[curve.length - 1]?.temperature_rise_k) : Number.NaN;
        let segmentOffset = 0;
        const segmentPeaksValid = Array.isArray(segmentPeaks) && segmentPeaks.length === params.load_cycle.length
          && segmentPeaks.every((row: any, index: number) => {
            const expected = params.load_cycle[index];
            const start = segmentOffset;
            segmentOffset += expected.duration_s;
            return row?.segment === index + 1
              && row?.duration_s === expected.duration_s
              && row?.current_a === expected.current_a
              && Number.isFinite(row?.peak_time_in_cycle_s)
              && row.peak_time_in_cycle_s >= start - 1e-9
              && row.peak_time_in_cycle_s <= segmentOffset + 1e-9
              && Number.isFinite(row?.temperature_rise_k)
              && row.temperature_rise_k >= 0
              && row.temperature_rise_k <= curvePeak + temperatureTolerance;
          });
        if (!computed.result || computed.result.periodic_steady_state !== true
            || computed.result.engineering_approval !== false
            || !Number.isInteger(computed.result.converged_cycles) || computed.result.converged_cycles < 1
            || !Number.isFinite(computed.result.peak_temperature_rise_k)
            || !Number.isFinite(computed.result.peak_time_in_cycle_s)
            || computed.result.peak_time_in_cycle_s < 0 || computed.result.peak_time_in_cycle_s > expectedPeriod
            || !Number.isFinite(period) || period <= 0 || Math.abs(period - expectedPeriod) > 1e-9 * Math.max(period, 1)
            || !Array.isArray(curve) || curve.length < 2 || curve[0]?.time_s !== 0 || curve[curve.length - 1]?.time_s !== period
            || curve.some((row: any, index: number) => !Number.isFinite(row?.time_s)
              || !Number.isFinite(row?.temperature_rise_k) || row.temperature_rise_k < 0
              || index > 0 && row.time_s <= curve[index - 1].time_s)
            || !Number.isFinite(curvePeak)
            || Math.abs(curvePeak - computed.result.peak_temperature_rise_k) > temperatureTolerance
            || !Number.isFinite(boundaryGap) || boundaryGap < 0
            || !Number.isFinite(measuredBoundaryGap) || Math.abs(boundaryGap - measuredBoundaryGap) > temperatureTolerance
            || boundaryGap > temperatureTolerance || !segmentPeaksValid) {
          throw new StudioError({ code: 'PERIODIC_ARTIFACT_INVALID', message: '插件周期工件的时间曲线、峰值、周期闭合或分段极值不一致；未保存结果。' }, 500);
        }
        return savePeriodicRating(studio.home, {
          schema: 'cablesim.studio.periodic-rating-run/1',
          run: computed.run, case: computed.case, input: computed.input, result: computed.result,
          assessment: {
            ambient_temperature_c,
            conductor_limit_c,
            source: temperature_limit_source.trim(),
          },
        });
      } },

    { id: 'emergency-rating.list', title: '应急负荷计算记录', kind: 'read', parameters: obj({}),
      description: '列出本机保存的 IEC 60853-2 §8.1 应急响应记录；每条记录保留来源阶跃响应、计算工件和插件版本。',
      execute: async (): Promise<EmergencyRatingRecord[]> => listEmergencyRatings(studio.home) },
    { id: 'emergency-rating.run', title: '运行 IEC 60853 应急电流校核', kind: 'run',
      parameters: obj({
        circuit_id: str({ minLength: 1, maxLength: 128, description: '热对象 / 回路追溯标识' }),
        reference_current_a: num({ exclusiveMinimum: 0, description: '额定阶跃响应参考电流，A' }),
        initial_current_a: num({ minimum: 0, description: '应急前稳态电流，A' }),
        initial_to_reference_resistance_ratio: num({ exclusiveMinimum: 0, maximum: 1, description: '初始温度电阻与参考温度电阻之比' }),
        steady_joule_rise_k: num({ exclusiveMinimum: 0, description: '参考电流对应的稳态焦耳温升，K' }),
        rated_response: arr(obj({
          time_s: num({ exclusiveMinimum: 0, description: '额定阶跃响应时间，s' }),
          rise_k: num({ exclusiveMinimum: 0, description: '额定阶跃温升，K' }),
        }), { minItems: 1, maxItems: 10000 }),
        overload_current_a: opt(num({ exclusiveMinimum: 0, description: '待校核恒定应急电流，A' })),
        response_source: str({ minLength: 1, maxLength: 1000, description: '额定阶跃响应的计算、试验或标准算例来源' }),
        source: str({ minLength: 1, maxLength: 1000, description: '初始状态、电阻比、稳态温升和工况来源' }),
      }),
      description: '按 IEC 60853-2 §8.1 / AMD1:2008 附录 F.6.2 已实现子集计算给定热独立回路的应急电流响应。必须提供同一热路的有来源额定阶跃响应；不自动生成电缆/管内热网络，不覆盖三回路组或完整 IEC 60853 应急推导。',
      execute: async (params: {
        circuit_id: string; reference_current_a: number; initial_current_a: number;
        initial_to_reference_resistance_ratio: number; steady_joule_rise_k: number;
        rated_response: { time_s: number; rise_k: number }[];
        overload_current_a?: number; response_source: string; source: string;
      }): Promise<EmergencyRatingRecord> => {
        const input = {
          schema_version: 'cablesim.iec60853-emergency/1',
          scope: 'thermally_isolated_circuit',
          ...params,
          rated_response: params.rated_response.map(row => ({ ...row })),
          response_source: params.response_source.trim(), source: params.source.trim(),
        };
        const computed = await studio.core.call<any>('emergency-rating.run', { input });
        if (computed.case?.status !== 'succeeded') {
          const error = computed.case?.error ?? { code: 'EMERGENCY_RATING_FAILED', message: '应急响应计算失败；未保存结果。' };
          throw new StudioError({ code: error.code ?? 'EMERGENCY_RATING_FAILED', message: error.message ?? '应急响应计算失败。', ...(error.path ? { path: error.path } : {}) }, 422);
        }
        if (!computed.result || !Array.isArray(computed.result.current_curve)
            || !Number.isFinite(computed.result.current_curve[0]?.permissible_current_a)) {
          throw new StudioError({ code: 'EMERGENCY_ARTIFACT_MISSING', message: '插件未返回有效的应急电流曲线；未保存结果。' }, 500);
        }
        return saveEmergencyRating(studio.home, {
          schema: 'cablesim.studio.emergency-rating-run/1',
          run: computed.run, case: computed.case, input: computed.input, result: computed.result,
        });
      } },
  ];
}
