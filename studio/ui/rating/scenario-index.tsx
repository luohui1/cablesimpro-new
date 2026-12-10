import { Link } from '@tanstack/react-router';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Icon } from '@/kit/icon';
import { PageHeader } from '@/kit/workbench/page';
import { RatingFrame } from './frame';
import { useStart } from './queries';

const SINGLE = 'system.cu-xlpe-10kv-240';
const THREE = 'huayuan.yjv22-15kv-240';
const resultViews = [
  { title: '空气敷设', summary: '地上 · 单芯接触品字形，非连续梯架或夹具。遮阳、日晒和高温是同一布置的不同工况。',
    visual: '敷设断面 · 额定热边界 · 载流量曲线', href: '/air-rating', icon: 'result/field' },
  { title: '周期负荷', summary: '用有效阶跃响应与周期负荷序列，查看最高温度和完整周期。',
    visual: '导体温度–时间 · 负荷阶梯 · 分段峰值', href: '/periodic-rating', icon: 'result/radial' },
  { title: '应急负荷', summary: '按输入响应、初始负荷与各候选持续时间查看允许电流。',
    visual: '允许电流–持续时间 · 阶跃响应', href: '/emergency-rating', icon: 'result/radial' },
  { title: '短路容量', summary: '打开适用型号的参数页，查看该型号版本已保存的短路计算。',
    visual: '导体与金属套 / 屏蔽容量', href: '/library', icon: 'nav/library' },
] as const;

function Layouts({ model, title }: { model: string; title: string }) {
  const start = useStart(model);
  return <section className="min-w-0 rounded-xl border border-line bg-surface p-4" aria-label={title}>
    <h3 className="m-0 mb-2 text-h3">{title}</h3>
    {start.isPending ? <p className="m-0 text-sm text-ink-2">正在读取模板…</p>
      : start.isError ? <p role="status" className="m-0 text-sm text-ink-2">未能读取示例型号的模板。可到新建工程选择其他型号。</p>
      : <ul className="m-0 list-none divide-y divide-line p-0">{start.data.layouts.map(layout => <li key={layout.kind}>
        <Link to="/workbench" search={{ model, layout: layout.kind }} className="flex items-center justify-between gap-2 rounded-md px-2 py-2 text-sm text-ink hover:bg-hover">
          <span>{layout.label}</span>
          <span className="flex shrink-0 items-center gap-2 text-xs text-ink-2">{layout.circuits} 回<Icon name="action/chevron-right" /></span>
        </Link>
      </li>)}</ul>}
  </section>;
}

export function ScenarioIndex() {
  return <RatingFrame>
    <PageHeader title="场景与结果" />
    <div className="min-h-0 flex-1 overflow-auto px-4 py-5 sm:px-6">
      <main className="mx-auto grid max-w-5xl gap-5">
        <section aria-labelledby="scene-other" className="grid gap-3">
          <h2 id="scene-other" className="m-0 text-h2">先看地上敷设与负荷校核</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {resultViews.map(item => <article key={item.href} className="flex min-w-0 flex-col gap-3 rounded-xl border border-line bg-surface p-4">
              <div className="flex items-center gap-2"><Icon name={item.icon} /><h3 className="m-0 text-h3">{item.title}</h3></div>
              <p className="m-0 flex-1 text-sm text-ink-2">{item.summary}</p>
              <span className="text-xs font-medium text-ink">{item.visual}</span>
              <Link to={item.href} aria-label={`打开${item.title}`} className={buttonVariants({ variant: 'outline', size: 'sm', className: 'self-start' })}>打开<Icon name="action/chevron-right" data-icon="inline-end" /></Link>
            </article>)}
          </div>
        </section>
        <section aria-labelledby="scene-steady" className="grid gap-3">
          <div>
            <h2 id="scene-steady" className="m-0 text-h2">地下敷设 · 载流量与温度</h2>
            <p className="m-0 mt-1 text-sm text-ink-2">选择模板进入新建工程，核对输入后再计算。所有模板可看敷设断面；仅在计算发布了土壤数据时显示温度场。其余有效结果只显示实际算出的电缆温度，几何模板本身不保证方法可算。</p>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <Layouts model={SINGLE} title="单芯模板" />
            <Layouts model={THREE} title="三芯模板" />
          </div>
        </section>
        <section aria-labelledby="scene-remote" className="grid gap-2 border-t border-line pt-4">
          <div className="flex items-center gap-2"><h2 id="scene-remote" className="m-0 text-h2">有限元与远端</h2><Badge variant="outline">需要外部结果</Badge></div>
          <p className="m-0 text-sm text-ink-2">工况计划与回执不等于已求解的温度场。自定义三芯排管目前是断面预览，不作为求解结果。</p>
          <div className="flex flex-wrap gap-2">
            <Link to="/fem-plan" className={buttonVariants({ variant: 'outline', size: 'sm' })}>FEM 工况计划</Link>
            <Link to="/remote-results" className={buttonVariants({ variant: 'outline', size: 'sm' })}>超算结果回执</Link>
          </div>
        </section>
      </main>
    </div>
  </RatingFrame>;
}
