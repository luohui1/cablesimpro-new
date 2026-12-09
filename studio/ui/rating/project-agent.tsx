import { useNavigate } from '@tanstack/react-router';
import { PROJECT_TASKS, type ProjectTask } from '@/agent/project-draft';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
  const navigate = useNavigate();
  const saved = record?.id === shown?.id ? record : undefined;
  const stale = Boolean(shown && shown.inputs_sha256 !== view.inputs_sha256);
  const ampacity = saved?.status === 'succeeded' ? saved.summary?.ampacity : null;
  const method = saved?.method_card?.method;
  const runStatus = !shown ? '还没有校核运行记录'
    : !saved ? '仅有记录索引，未取得详情'
    : saved.status === 'failed' ? '运行失败，没有可用的结果' : '运行成功';
  const text = (value: string) => <span className="block max-w-32 whitespace-normal break-words" title={value}>{value}</span>;
  const evidence = [
    { label: '工程', value: text(view.meta.name) },
    { label: '当前输入', value: `修订 ${view.meta.revision}` },
    { label: '运行记录', value: text(shown ? `第 ${shown.sequence} 次 · ${runStatus}` : runStatus) },
    ...(method ? [{ label: '计算方法', value: text(method) }] : []),
    ...(saved ? [{ label: '插件版本', value: saved.plugin_version }] : []),
    ...(ampacity ? [
      { label: '允许电流', value: fixed(ampacity.value_a), unit: 'A' },
      { label: '先到温限', value: text(names(ampacity.limiting_cable)) },
    ] : []),
  ];

  const handoff = (task: ProjectTask) => void navigate({ to: '/agent', search: {
    project: view.meta.id, revision: view.meta.revision, run: shown?.id, task,
  } });

  return <Panel title="工程上下文" tools={stale && <Badge variant="attention">旧输入结果</Badge>}>
    <div className="flex flex-col gap-4 p-4">
      <PropertyList rows={evidence} />
      {stale && <p className="m-0 text-sm text-attention-ink">运行记录的输入与当前工程不同。下方操作会明确区分这两份数据。</p>}
      <div className="flex flex-col gap-2 border-t border-line pt-4">
        <Button variant="outline" onClick={() => handoff('inspect')}>带当前上下文去 Agent<Icon name="action/arrow-right" data-icon="inline-end" /></Button>
        <Button variant="outline" onClick={() => handoff('rate')}><Icon name={PROJECT_TASKS.rate.icon} data-icon="inline-start" />{PROJECT_TASKS.rate.label}</Button>
        <Button variant="outline" onClick={() => handoff('compare')}><Icon name={PROJECT_TASKS.compare.icon} data-icon="inline-start" />{PROJECT_TASKS.compare.label}</Button>
        <p className="m-0 text-sm text-ink-2">入口只带工程编号和修订。发送后，配置的模型可能读取关联工程资料；求解仍在本机，修改须审批。</p>
      </div>
    </div>
  </Panel>;
}
