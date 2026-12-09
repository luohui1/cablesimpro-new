import type { ProductCad } from '../shared/cad.ts';
import type { RunRecord, SpecView } from '../shared/types.ts';
import { StudioError } from './core.ts';
import type { Studio } from './operations.ts';
import { ProductCadStore, validateCadSelection } from './product-cad-store.ts';
import { inputsDigest } from './store.ts';

export interface RunComparisonCadInput {
  project: string;
  baseline: string;
  candidate: string;
  side: 'baseline' | 'candidate';
  generate?: boolean;
}

export type RunComparisonCad =
  | { status: 'ready'; spec: string; version: number; cad: ProductCad }
  | { status: 'missing'; spec: string; version: number; reason: string }
  | { status: 'unavailable'; reason: string };

const changed = () => new StudioError({
  code: 'COMPARISON_CAD_SOURCE_MISMATCH', message: '保存的校核输入与规格版本或 CAD 工件摘要不一致。未改用新版，也未重建或替换原工件。',
}, 409);

const unavailable = (reason: string): RunComparisonCad => ({ status: 'unavailable', reason });
const EXPECTED_BUILD_REFUSALS = new Set(['CAD_INPUT_UNSUPPORTED', 'CAD_ENVIRONMENT_MISSING', 'CAD_BUILD_FAILED', 'CAD_ARTIFACT_TOO_LARGE']);

function eligible(op: RunComparisonCadInput, id: string, run: RunRecord): void {
  if (run.id !== id || run.project.id !== op.project) throw changed();
  if (run.kind !== 'rating' || run.status !== 'succeeded' || !Number.isFinite(run.summary?.ampacity?.value_a)) {
    throw new StudioError({ code: 'COMPARISON_INCOMPLETE', message: '结构对比需要同一工程的两条有效载流量校核。' }, 422);
  }
  if (inputsDigest(run.inputs) !== run.inputs_sha256) throw changed();
}

/** Historic collar: archived records fix identity; reading never runs the native CAD worker. */
export async function runComparisonCad(studio: Studio, input: RunComparisonCadInput): Promise<RunComparisonCad> {
  const baseline = studio.store.run(input.project, input.baseline);
  const candidate = studio.store.run(input.project, input.candidate);
  eligible(input, input.baseline, baseline);
  eligible(input, input.candidate, candidate);
  const cable = (input.side === 'baseline' ? baseline : candidate).inputs.cable;
  const spec = cable.id;
  const version = /^[1-9]\d*$/.test(cable.version) ? Number(cable.version) : NaN;
  if (!Number.isSafeInteger(version) || !/^[a-f0-9]{64}$/.test(cable.content_sha256)) {
    return unavailable('这条校核没有可核对的产品库规格版本和内容摘要，不能打开或生成 CAD。');
  }
  try { validateCadSelection(spec, version); }
  catch (error) {
    if (error instanceof StudioError && error.code === 'CAD_SELECTION_INVALID') {
      return unavailable('这条校核没有可定位的产品库规格标识，不能打开或生成 CAD。');
    }
    throw error;
  }
  const requireExact = (): SpecView => {
    const selected = studio.library.specView(spec, version);
    if (selected.spec.id !== spec || selected.version.number !== version
        || selected.version.content_sha256 !== cable.content_sha256 || selected.entry.content_sha256 !== cable.content_sha256) throw changed();
    return selected;
  };
  let selected: SpecView;
  try { selected = requireExact(); }
  catch (error) {
    if (error instanceof StudioError && error.code === 'SPEC_UNKNOWN') {
      return unavailable('本机产品库里没有校核使用的原规格版本。不能改用最新版或其他型号。');
    }
    throw error;
  }
  const ready = (cad: ProductCad): RunComparisonCad => {
    if (cad.spec !== spec || cad.version !== version || cad.content_sha256 !== cable.content_sha256) throw changed();
    return { status: 'ready', spec, version, cad };
  };
  const existing = new ProductCadStore(studio.home).read(selected);
  if (existing) return ready(existing);
  if (input.generate !== true) return { status: 'missing', spec, version, reason: '未找到这个精确版本的本机 CAD 归档。可按原规格生成；不会重新做载流量校核。' };

  try {
    return ready(await studio.invoke('library.geometry', { spec, version }, {
      by: 'human',
      // invoke waits for the host to be ready. Check the identity again immediately before selecting the input.
      assertScope: () => { requireExact(); },
    }) as ProductCad);
  } catch (error) {
    if (error instanceof StudioError && EXPECTED_BUILD_REFUSALS.has(error.code)) return unavailable(error.message);
    throw error;
  }
}
