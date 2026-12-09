import { useAui, useAuiState } from '@assistant-ui/react';
import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import type { AgentProjectScope, ProjectView, RunHeader } from '@shared/types';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item';
import { Icon } from '@/kit/icon';
import { useRun } from '@/state/queries';
import { PROJECT_TASKS } from './project-draft';

/** Context is a frozen reference, not a copy placed inside the model's or user's message. */
export function ProjectContext({ scope, project, error, stale, blocked, savedSession }: {
  scope: AgentProjectScope; project?: ProjectView; error?: string; stale: boolean; blocked: boolean; savedSession: boolean;
}) {
  const aui = useAui();
  const draft = useAuiState(state => state.composer.text.trim());
  const hasCustomDraft = Boolean(draft && !Object.values(PROJECT_TASKS).some(task => task.prompt === draft));
  const run = useRun(scope.projectId, scope.runId);
  const comparable = project?.runs.filter(record => record.kind === 'rating' && record.status === 'succeeded') ?? [];
  const historical = Boolean(run.data && project && run.data.inputs_sha256 !== project.inputs_sha256);
  return <section aria-label="已绑定工程上下文" className="mx-auto w-full max-w-4xl shrink-0 px-3 pt-1 sm:px-6 sm:pt-3"><div className="rounded-2xl border border-line bg-surface px-2 pb-2 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300 sm:px-3">
    <Item size="sm" className="gap-2 px-0">
      <ItemMedia variant="tile" className="hidden sm:flex"><Icon name="nav/workbench" /></ItemMedia>
      <ItemContent>
        <ItemTitle><span className="truncate">{project?.meta.name ?? (error ? '工程不可用' : '正在读取工程…')}</span></ItemTitle>
        <ItemDescription>修订 {scope.expectedRevision}
          {scope.runId && (run.data ? ` · 运行记录 #${run.data.sequence}` : run.error ? ' · 记录无法读取' : ' · 正在读运行记录')}</ItemDescription>
      </ItemContent>
      <ItemActions className="justify-end gap-1">
        {historical && <Badge variant="attention">旧输入结果</Badge>}
        {stale && <Badge variant="attention">当前修订已变更</Badge>}
        <Link to="/p/$projectId" params={{ projectId: scope.projectId }} search={{ run: scope.runId }} className={buttonVariants({ variant: 'secondary', size: 'xs' })}>
          <Icon name="action/external" data-icon="inline-start" />{scope.runId ? '打开运行记录' : '打开工程'}
        </Link>
      </ItemActions>
    </Item>
    {error
      ? <Alert variant="destructive"><Icon name="status/error" /><AlertTitle>读不到工程</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>
      : stale
        ? <div className="flex flex-wrap items-center gap-2 rounded-lg bg-attention-fill px-2 py-1">
          <p role="status" className="m-0 text-sm text-attention-ink">{savedSession ? '对话绑定旧修订，仍可查询已知编号的历史记录。' : '这份入口绑定旧修订，请先更新上下文再发送。'}</p>
          {project && <Link to="/agent" search={{ project: scope.projectId, revision: project.meta.revision, run: scope.runId, task: 'inspect' }}
            className={buttonVariants({ variant: 'outline', size: 'xs' })}>以当前修订开启新对话</Link>}
        </div>
        : <div className="flex flex-wrap gap-1" aria-label="工程任务">
          {[PROJECT_TASKS.preflight, PROJECT_TASKS.inspect, PROJECT_TASKS.rate, PROJECT_TASKS.edit].map(task => <Button key={task.label} variant="secondary" size="xs" title={task.hint}
            disabled={blocked || hasCustomDraft} onClick={() => aui.composer().setText(task.prompt)}><Icon name={task.icon} data-icon="inline-start" className="hidden sm:block" />{task.label}</Button>)}
          <ComparePicker runs={comparable} selected={scope.runId} disabled={blocked || hasCustomDraft}
            onChoose={(baseline, candidate) => aui.composer().setText(
              `请使用本机工具比较已保存的校核记录：基准 #${baseline.sequence}（记录 ID：${baseline.id}），对照 #${candidate.sequence}（记录 ID：${candidate.id}）。标明计算口径、允许电流和可比较性；不重算，不修改项目。`)} />
        </div>}
  </div></section>;
}

function ComparePicker({ runs, selected, disabled, onChoose }: {
  runs: RunHeader[]; selected?: string; disabled: boolean; onChoose: (baseline: RunHeader, candidate: RunHeader) => void;
}) {
  const [open, setOpen] = useState(false);
  const [baseline, setBaseline] = useState('');
  const [candidate, setCandidate] = useState('');
  const first = runs.find(record => record.id === baseline);
  const second = runs.find(record => record.id === candidate);
  const items = runs.map(record => ({ value: record.id, label: `#${record.sequence} · ${record.title}` }));
  return <Dialog open={open} onOpenChange={next => {
    if (next) {
      setBaseline(runs.find(record => record.id === selected)?.id ?? '');
      setCandidate('');
    }
    setOpen(next);
  }}>
    <DialogTrigger render={<Button variant="secondary" size="xs" disabled={disabled || runs.length < 2}
      title={runs.length < 2 ? '至少需要两条成功的载流量校核记录' : PROJECT_TASKS.compare.hint} />}><Icon name="action/history" data-icon="inline-start" className="hidden sm:block" />{PROJECT_TASKS.compare.label}</DialogTrigger>
    <DialogContent className="max-w-md">
      <DialogHeader>
        <DialogTitle>选择要比较的记录</DialogTitle>
        <DialogDescription>只比较已保存的成功校核，不启动新计算，也不修改输入。</DialogDescription>
      </DialogHeader>
      <div className="flex min-w-0 flex-col gap-3">
        <Select value={baseline || null} onValueChange={value => setBaseline(value ?? '')} items={items}>
          <SelectTrigger aria-label="基准记录"><SelectValue placeholder="选择基准记录" /></SelectTrigger>
          <SelectContent>{items.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={candidate || null} onValueChange={value => setCandidate(value ?? '')} items={items}>
          <SelectTrigger aria-label="对照记录"><SelectValue placeholder="选择对照记录" /></SelectTrigger>
          <SelectContent>{items.map(item => <SelectItem key={item.value} value={item.value} disabled={item.value === baseline}>{item.label}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <DialogFooter><Button disabled={!first || !second || first.id === second.id} onClick={() => {
        if (!first || !second || first.id === second.id) return;
        onChoose(first, second);
        setOpen(false);
      }}>填入比较任务</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
