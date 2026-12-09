// A separate user-triggered geometry gallery. Examples are not engineering library entries or Agent tools.
import { obj, str } from '@earendil-works/pi-schema';
import type { CadDesignExample, DesignCad } from '../shared/cad.ts';
import { StudioError } from './core.ts';
import type { Operation, Studio } from './operations.ts';

const example: CadDesignExample = {
  id: 'yjv72-1x120',
  title: 'YJV72 8.7/15 kV · 1×120 mm²',
  kind: 'design-example',
  subtitle: '单芯铝丝铠装 · 逐层检视导体绞线、铜丝屏蔽与反向扎带',
  source: 'CableSimPro YJV72 设计样例。部分标称尺寸据 GB/T 12706.2–2020；绞距、丝数等为明示设计输入。各字段出处见样例来源。',
  limitations: [
    '设计样例，非厂家制造数据、标准合规结论或工程产品规格。',
    '仅为几何实体预览。未运行热校核、短路校核或有限元，不可作为生产或验收依据。',
    '180 mm 指设计截取长度与外护套长度；螺旋结构的 STEP 总包围盒轴向可略长。',
  ],
};

export const designCadExamples = (): CadDesignExample[] => [example];

export function designCadOperation(studio: Studio): Operation {
  let pending: Promise<DesignCad> | undefined;
  return {
    id: 'cad.example', title: '生成设计样例 CAD', kind: 'run', human_only: true,
    description: '用已封签的本机几何插件构建固定设计样例，不添加工程或型号，不运行载流量和有限元。',
    parameters: obj({ id: str({ description: 'CAD 样例标识' }) }),
    execute: async ({ id }: { id: string }) => {
      if (id !== example.id) throw new StudioError({ code: 'CAD_EXAMPLE_UNKNOWN', message: '没有这个 CAD 设计样例。', path: '/id' }, 404);
      // Three viewers (or a folded/reopened viewer) do not dispatch three native builds. An error is retryable.
      pending ??= studio.core.call<Omit<DesignCad, 'example'>>('cad.example.geometry').then(model => ({ ...model, example }))
        .catch(error => { pending = undefined; throw error; });
      return pending;
    },
  };
}
