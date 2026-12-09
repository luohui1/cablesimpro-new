import { bool, int, num, obj, oneOf, opt, str } from '@earendil-works/pi-schema';
import type { CorrectionBaseline, CorrectionCheck, CorrectionPending, Gb50217Correction } from '../shared/model-types.ts';
import type { Parts } from '../shared/types.ts';
import { StudioError } from './core.ts';
import type { CoreCorrection } from './correction.ts';
import type { Context, Operation, Studio } from './operations.ts';
import { digest, inputsDigest } from './store.ts';

const arrangements = ['single', 'group', 'ladder', 'tray', 'outdoor'] as const;
type Arrangement = typeof arrangements[number];
const names: Record<Arrangement, string> = {
  single: '空气中单根', group: '空气单层水平并列', ladder: '梯架', tray: '托盘', outdoor: '户外明敷无遮阳',
};
interface AirParams {
  project: string; baseline_current_a: number; baseline_ambient_c: number; baseline_source: string; baseline_sha256: string; baseline_page: number;
  ambient_c: number; voltage_v: number; frequency_hz: number; arrangement: Arrangement; count_per_layer: number; layer_count: number;
  horizontal_center_spacing_m?: number; vertical_center_spacing_m?: number; layout_source: string; confirmed?: boolean;
  expected_inputs_sha256?: string; confirmation_sha256?: string;
}

type Save = (meta: { id: string; name: string }, parts: Parts, context: Context, baseline: CorrectionBaseline, checks: CorrectionCheck[],
  done: CoreCorrection, arrangement: Arrangement) => Gb50217Correction;

export function airCorrectionOperation(studio: Studio, save: Save): Operation {
  const positive = (description: string, maximum?: number) => num({ description, exclusiveMinimum: 0, ...(maximum ? { maximum } : {}) });
  const temp = (description: string) => num({ description, exclusiveMinimum: -273.15, maximum: 250 });
  return {
    id: 'correction.gb50217_air', title: '空气、桥架与户外载流量校正', kind: 'run', human_only: true,
    description: '对已有原件的单根空气基准使用 GB 50217 校正，保存实际布置、原件与系数依据；不是允许电流直算。',
    parameters: obj({
      project: str(), arrangement: oneOf([...arrangements]),
      baseline_current_a: positive('原件中单根允许电流，A'), baseline_ambient_c: temp('基准的空气温度，°C'),
      baseline_source: str({ minLength: 4, maxLength: 500 }), baseline_sha256: str({ pattern: '^[0-9a-f]{64}$' }),
      baseline_page: int({ minimum: 1, maximum: 100000 }),
      ambient_c: temp('实际空气温度，°C'), voltage_v: positive('实际线电压，V', 10000), frequency_hz: positive('实际频率，Hz', 65),
      count_per_layer: int({ minimum: 1, maximum: 100 }), layer_count: int({ minimum: 1, maximum: 4 }),
      horizontal_center_spacing_m: opt(positive('并列相邻电缆中心距，m', 100)),
      vertical_center_spacing_m: opt(positive('各层的垂直中心距，m', 100)),
      layout_source: str({ minLength: 4, maxLength: 1000 }), confirmed: opt(bool()),
      expected_inputs_sha256: opt(str({ pattern: '^[0-9a-f]{64}$' })), confirmation_sha256: opt(str({ pattern: '^[0-9a-f]{64}$' })),
    }),
    execute: async (params: AirParams, context: Context): Promise<CorrectionPending | Gb50217Correction> => {
      if (context.by !== 'human') throw new StudioError({ code: 'REVIEW_FORBIDDEN', message: '空气基准和实际敷设只能由工程师核对。' }, 403);
      const source = params.baseline_source.trim();
      const layoutSource = params.layout_source.trim();
      if (source.length < 4 || layoutSource.length < 4) throw new StudioError({ code: 'AIR_CORRECTION_INPUT', message: '基准原件和实际敷设都要保留明确出处。', path: source.length < 4 ? '/baseline_source' : '/layout_source' });
      const { core, store } = studio;
      const meta = store.meta(params.project);
      const parts = store.parts(params.project);
      const inputs_sha256 = inputsDigest(parts);
      if ((params.confirmed || params.expected_inputs_sha256) && params.expected_inputs_sha256 !== inputs_sha256) {
        throw new StudioError({ code: 'CORRECTION_STALE_INPUTS', message: '型号或工程输入已变化，请刷新后重新核对。' }, 409);
      }
      const evidence = {
        current_a: params.baseline_current_a, ambient_c: params.baseline_ambient_c, source,
        sha256: params.baseline_sha256, page: params.baseline_page, confirmed: params.confirmed === true,
      };
      const actual = {
        arrangement: params.arrangement, count_per_layer: params.count_per_layer, layer_count: params.layer_count,
        horizontal_center_spacing_m: params.horizontal_center_spacing_m, vertical_center_spacing_m: params.vertical_center_spacing_m,
        ambient_c: params.ambient_c, voltage_v: params.voltage_v, frequency_hz: params.frequency_hz,
        layout_source: layoutSource, confirmed: params.confirmed === true,
      };
      const input = { cable: parts.cable, actual, baseline: evidence };
      const confirmation_sha256 = digest({
        project: params.project, inputs_sha256, actual: { ...actual, confirmed: false }, baseline: { ...evidence, confirmed: false },
      });
      if (params.confirmed && params.confirmation_sha256 !== confirmation_sha256) {
        throw new StudioError({ code: 'CORRECTION_STALE_INPUTS', message: '预检后基准或敷设发生变化，请重新预检和确认。' }, 409);
      }
      const preview = await core.call<{ diameter_m: number; cable_count: number }>('correction.gb50217_air', { ...input, preview: true });
      const baseline: CorrectionBaseline = {
        run: 'external', sequence: 0, ampacity_a: params.baseline_current_a, ambient_c: params.baseline_ambient_c,
        depth_m: null, soil_thermal_resistivity: null, record_digest: evidence.sha256,
        source, printed_page: evidence.page,
      };
      const checks: CorrectionCheck[] = [
        { item: '已填写外部基准的原件、页码及人工提供的摘要', passed: true, detail: `${source}，第 ${evidence.page} 页；未由软件比对原件` },
        { item: params.arrangement === 'outdoor' ? '基准与实际空气同温' : '室内空气基准是 40 °C', passed: true, detail: `${evidence.ambient_c} °C` },
        { item: '使用当前项目的同一型号快照', passed: true, detail: `${parts.cable.name} · 库版本 ${parts.cable.version}` },
        { item: '实际布局和电缆外径通过几何预检', passed: true, detail: `${names[params.arrangement]}，共 ${preview.cable_count} 根，外径 ${(preview.diameter_m * 1000).toFixed(3)} mm；表格适用性由插件在计算时检查` },
      ];
      if (params.confirmed !== true) return {
        needs_confirmation: true, baseline, checks, confirmation_sha256,
        message: '预检不生成电流结果。请核对基准是同型号、同正常温限、同电压与频率的单根空气允许电流，未作分组或日照校正；并核实所填实际布置和自然通风条件。',
      };
      const done = await core.call<CoreCorrection>('correction.gb50217_air', input);
      return save(meta, parts, context, baseline, checks, done, params.arrangement);
    },
  };
}
