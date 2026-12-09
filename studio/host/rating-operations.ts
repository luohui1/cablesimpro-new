// Operations of the rating workbench that only a person's screen needs: the starting point of a new project. They have no
// agent tool name, so the agent's tool set is the one it had.
import { bool, num, obj, oneOf, opt, str } from '@earendil-works/pi-schema';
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
        model_id: string; ambient_temperature_c: number; current_a: number; frequency_hz: number;
        bonding: 'both_ends' | 'single_point'; ks: number; kp: number; eddy: 'ignored' | 'trefoil';
        air_support: 'ladder_cleats'; wall_clearance_m: number; direct_solar: boolean;
        solar_surface_material?: 'bitumen_jute' | 'cr' | 'pvc' | 'pe' | 'other';
        solar_absorption_coefficient?: number; solar_absorption_source?: string;
        solar_irradiance_w_m2?: number; source: string;
      }): Promise<AirRatingRecord> => {
        const cable = studio.library.ratingEntry(params.model_id);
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
  ];
}
