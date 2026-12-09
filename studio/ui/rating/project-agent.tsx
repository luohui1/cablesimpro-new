import { Link } from '@tanstack/react-router';
import { PROJECT_TASKS, type AgentSearch, type ProjectTask } from '@/agent/project-draft';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Disclosure } from '@/kit/disclosure';
import { Icon } from '@/kit/icon';
import { PropertyList } from '@/kit/properties';
import { Panel } from '@/kit/workbench/page';
import { fixed } from '@shared/format';
import type { ProjectView, RunHeader, RunRecord } from '@shared/types';

export function ProjectAgent({ view, shown, record, names }: {
  view: ProjectView;
  shown?: RunHeader;
  record?: RunRecord;
  names: (id: string) => string;
}) {
  // The anchored run is immutable evidence, not permission to operate on old inputs.
  // Always bind commands to the live revision; the server checks the scope again.
  const saved = shown && record?.id === shown.id ? record : undefined;
  const historical = Boolean(shown && shown.inputs_sha256 !== view.inputs_sha256);
  const ampacity = saved?.status === 'succeeded' ? saved.summary?.ampacity : undefined;
  const method = saved?.method_card?.method;
  const title = !shown ? '还没有运行记录' : `运行 #${shown.sequence}`;
  const context = !shown ? '当前工程输入' : historical ? '历史输入' : '与当前输入一致';
  const state = !shown ? undefined : shown.status === 'failed' ? '运行失败' : saved ? '运行成功' : '运行成功 · 详情未取得';
  const limitCable = ampacity ? names(ampacity.limiting_cable) : '';
  const readableName = ampacity && limitCable !== ampacity.limiting_cable ? limitCable : '记录未提供名称';
  const text = (value: string) => <span className="block max-w-36 whitespace-normal break-words" title={value}>{value}</span>;
  const evidence = [
    ...(ampacity ? [
      { label: '允许电流', value: fixed(ampacity.value_a), unit: 'A' },
      { label: '先到温限', value: text(readableName) },
    ] : []),
    ...(method ? [{ label: '计算方法', value: text(method) }] : []),
    ...(saved ? [{ label: '插件版本', value: saved.plugin_version }] : []),
  ];

  const search = (task: ProjectTask): AgentSearch => ({
    project: view.meta.id, revision: view.meta.revision, ...(shown && { run: shown.id }), task,
  });

  return <Panel title="工程上下文" tools={<span className="text-xs text-ink-2 tabular-nums">当前修订 {view.meta.revision}</span>}>
    <section aria-label="工程和运行状态" className="flex flex-col gap-3 border-b border-line p-4">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <p className="m-0 text-sm font-medium text-ink tabular-nums">{title}</p>
        <Badge variant={historical ? 'attention' : 'outline'}>{context}</Badge>
      </div>
      {state && <p className={`m-0 text-sm ${shown?.status === 'failed' ? 'text-error' : 'text-ink-2'}`}>{state}</p>}
      <div className="flex flex-wrap gap-1" aria-label="查看工程资料">
        <Link to="/p/$projectId" params={{ projectId: view.meta.id }} search={{ input: 'all', revision: view.meta.revision }}
          className={buttonVariants({ variant: 'ghost', size: 'sm' })}>查看当前参数</Link>
        {shown && <Link to="/p/$projectId" params={{ projectId: view.meta.id }} search={{ run: shown.id }}
          target="_blank" rel="noopener" title="在新页打开该条保存记录"
          className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
          <Icon name="action/external" data-icon="inline-start" />查看保存记录
        </Link>}
      </div>
    </section>
    {evidence.length > 0 && <Disclosure title="运行摘要">
      <div className="px-4 pb-4"><PropertyList rows={evidence} /></div>
    </Disclosure>}

    <section aria-label="继续使用 Agent" className="flex flex-col gap-3 p-4">
      <Link to="/agent" search={search('inspect')} className={buttonVariants({ variant: 'outline', className: 'w-full justify-between' })}>
        在 Agent 模式继续<Icon name="action/arrow-right" data-icon="inline-end" />
      </Link>
      <div className="flex flex-wrap gap-1" aria-label="工程任务">
        {(['preflight', 'compare', 'rate'] as const).map(task => <Link key={task} to="/agent" search={search(task)}
          title={PROJECT_TASKS[task].hint} className={buttonVariants({ variant: 'ghost', size: 'xs' })}>
          <Icon name={PROJECT_TASKS[task].icon} data-icon="inline-start" />{PROJECT_TASKS[task].label}
        </Link>)}
      </div>
      {historical && <p className="m-0 text-xs text-attention-ink">历史记录只读。预检或重算使用当前修订。</p>}
      <p className="m-0 text-xs text-ink-2">链接仅准备任务，不会发送。发送后，已配置模型可读取关联资料；计算在本机，修改须审阅。</p>
    </section>
  </Panel>;
}
