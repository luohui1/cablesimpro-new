// The model may request a registered presentation for an immutable run. It cannot supply facts, JSX or a URL.
import { obj, oneOf, str } from '@earendil-works/pi-schema';
import type { RunPresentation } from '../shared/types.ts';
import { designCadExamples } from './cad-examples.ts';
import { StudioError } from './core.ts';
import type { Operation, Studio } from './operations.ts';

export function visualizationOperations(studio: Studio): Operation[] {
  type Input = { project: string; run: string; view: RunPresentation };
  return [{
    id: 'run.present', tool: 'present_saved_run', title: '在对话展示保存结果', kind: 'read',
    description: '用工程里实际保存的运行生成可交互卡片，不能写输入或另跑计算。overview 为结果概览；chart 或 table 用于参数扫描与截面选型。图表只取原始保存数据；失败点与拒算候选不会填零。请先用 list_runs 确认记录。没有保存结果时不要展示估计值。',
    parameters: obj({
      project: str({ description: '运行所属工程标识' }),
      run: str({ description: '已经保存的运行标识' }),
      view: oneOf(['overview', 'chart', 'table'], { description: '概览、图表、数据表' }),
    }),
    execute: async ({ project, run, view }: Input) => {
      const record = studio.store.run(project, run);
      if (record.kind === 'rating' && view !== 'overview') {
        throw new StudioError({ code: 'RUN_PRESENTATION_UNAVAILABLE', message: '单次载流量校核只支持结果概览。图表与数据表适用于参数扫描或截面选型。', path: '/view' });
      }
      if (view === 'chart') {
        const samples = record.sweep?.points ?? record.selection?.candidates ?? [];
        if (!samples.some(row => typeof row.ampacity_a === 'number' && Number.isFinite(row.ampacity_a))) {
          throw new StudioError({ code: 'RUN_NO_CHART_DATA', message: '这条保存记录没有可绘制的允许电流。请用数据表查看失败原因。', path: '/view' });
        }
      }
      return { project: record.project.id, run: record.id, title: record.title, kind: record.kind, status: record.status, view,
        href: `/p/${record.project.id}?run=${record.id}` };
    },
    brief: ({ title, kind, status, view }) => ({ title, kind, status, view }),
    card: (_input, result) => ({ kind: 'run', project: result.project, run: result.run, href: result.href, presentation: result.view }),
  }, {
    id: 'cad.catalog', tool: 'list_cad_examples', title: '设计样件目录', kind: 'read',
    description: '读取工作台当前登记的 CAD 设计样件及限制，不生成几何、不读厂内工程。样件不能当作热计算产品库或真实厂验；需要生成请打开工作台。',
    parameters: obj({}),
    execute: async () => designCadExamples().map(({ id, title, subtitle, limitations }) => ({ id, title, subtitle, limitations })),
    card: () => ({ kind: 'open', label: 'CAD 设计样例', href: '/library?cad=true' }),
  }];
}
