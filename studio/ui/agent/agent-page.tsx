import { AssistantRuntimeProvider, useAui } from '@assistant-ui/react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect } from 'react';
import type { SpecView } from '@shared/types';
import { Button, buttonVariants } from '@/components/ui/button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Icon } from '@/kit/icon';
import { api } from '@/state/api';
import { useChat, useStatus } from '@/state/queries';
import { useAgentRuntime } from './runtime';
import { type AgentSearch, PROJECT_TASKS, cadDraftPrompt, cadDraftSource, projectScope } from './project-draft';
import { ProjectContext } from './project-context';
import { Thread } from './thread';
import { EngineeringCanvasLayout } from './engineering-canvas';
import { WorkbenchModelDraft, WorkbenchPicker } from './workbench-picker';

export function AgentPage({ sessionId, search = {} }: { sessionId?: string; search?: AgentSearch }) {
  const chat = useChat(sessionId);
  const scope = sessionId ? chat.data?.scope : projectScope(search);
  const project = useQuery({
    queryKey: ['project', scope?.projectId],
    queryFn: () => api.project(scope!.projectId),
    enabled: Boolean(scope),
  });
  const cad = sessionId ? undefined : cadDraftSource(search);
  const snapshot = useQuery({
    queryKey: ['agent', 'cad-reference', cad?.spec, cad?.version], enabled: Boolean(cad), retry: false,
    queryFn: () => api.op<SpecView>('library.spec.get', { spec: cad!.spec, version: cad!.version }),
    refetchOnMount: 'always',
  });
  const cadExact = Boolean(cad && snapshot.data?.spec.id === cad.spec && snapshot.data.version.number === cad.version && !snapshot.isError && !snapshot.isFetching);
  const cadInvalid = !sessionId && search.cadInvalid;
  const status = useStatus();
  const agent = status.data?.agent;
  const stale = Boolean(scope && project.data && scope.expectedRevision !== project.data.meta.revision);
  const blocked = !agent?.configured || Boolean(cadInvalid || (cad && !cadExact)) || (Boolean(sessionId) && !chat.data) || Boolean(scope && (!project.data || project.isError)) || (!sessionId && stale);
  const runtime = useAgentRuntime(sessionId, scope, blocked);
  const notice = status.isError
    ? <Alert variant="destructive" className="rounded-2xl"><Icon name="status/error" />
      <AlertTitle>无法连接工作台</AlertTitle>
      <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="min-w-0 flex-1">{status.error.message}</span>
        <Button variant="outline" size="sm" onClick={() => void status.refetch()}><Icon name="agent/retry" data-icon="inline-start" />重试</Button>
      </AlertDescription>
    </Alert>
    : chat.isError
      ? <Alert variant="destructive" className="rounded-2xl"><Icon name="status/error" /><AlertTitle>打不开这条对话</AlertTitle><AlertDescription><Button variant="link" size="sm" onClick={() => void chat.refetch()}>重试</Button></AlertDescription></Alert>
      : agent && !agent.configured
        ? <Alert className="rounded-2xl"><Icon name="status/warning" /><AlertTitle>尚未配置模型</AlertTitle><AlertDescription className="flex flex-wrap items-center gap-2">{scope
          ? <Link to="/p/$projectId" params={{ projectId: scope.projectId }} search={{ run: scope.runId }} className={buttonVariants({ variant: 'link', size: 'sm' })}>手动使用工作台</Link>
          : <Link to="/workbench" className={buttonVariants({ variant: 'link', size: 'sm' })}>手动使用工作台</Link>}
          {agent.hint && <span className="hidden sm:inline">{agent.hint}</span>}</AlertDescription></Alert>
        : undefined;

  const cadRefused = snapshot.isError || Boolean(snapshot.data && !snapshot.isFetching && !cadExact);
  const cadState = cadInvalid || (cad && !cadExact)
    ? <Alert variant={cadInvalid || cadRefused ? 'destructive' : 'default'} className="rounded-xl">
      <Icon name={cadInvalid || cadRefused ? 'status/error' : 'tool/view-3d'} />
      <AlertTitle>{cadInvalid ? 'CAD 链接不完整或无效' : cadRefused ? '找不到链接指定的保存版本' : '正在核对指定的保存版本'}</AlertTitle>
      <AlertDescription className="flex flex-wrap items-center gap-2">
        {snapshot.isError && <span>{snapshot.error.message}</span>}
        {!cadInvalid && cadRefused && <span>没有改用最新版，也没有生成 CAD。</span>}
        {cad && snapshot.isError && <Button variant="link" size="xs" onClick={() => void snapshot.refetch()}>重试读取</Button>}
        {!snapshot.isPending || cadInvalid ? <Link to="/agent" search={{}} className={buttonVariants({ variant: 'link', size: 'xs' })}>不带型号继续</Link> : null}
      </AlertDescription>
    </Alert> : cad && cadExact && snapshot.data
      ? <div role="status" className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-sm">
        <Icon name="tool/view-3d" /><span className="font-medium">CAD 草稿</span>
        <span className="min-w-0 truncate text-ink-2" title={snapshot.data.spec.name}>{snapshot.data.spec.name} · v{cad.version} · 未发送</span>
        <Link to="/library/$seriesId" params={{ seriesId: snapshot.data.series.id }} search={{ spec: cad.spec, version: cad.version, cad: true }}
          className={buttonVariants({ variant: 'ghost', size: 'xs', className: 'ml-auto' })}>查看保存版本</Link>
      </div> : null;

  return <AssistantRuntimeProvider runtime={runtime}>
    {!sessionId && search.task && <ProjectDraft prompt={PROJECT_TASKS[search.task].prompt} />}
    {cad && cadExact && <ProjectDraft prompt={cadDraftPrompt(cad)} />}
    {!sessionId && !scope && !cad && !cadInvalid && <WorkbenchModelDraft />}
    <EngineeringCanvasLayout sessionKey={sessionId ?? `new:${scope?.projectId ?? ''}:${cad?.spec ?? ''}:${cad?.version ?? ''}`}>
      <section aria-label="工程 Agent 对话" className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <header className="hidden shrink-0 border-b border-line bg-surface md:block">
          <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-3 px-6 py-3">
            <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-ink">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-field bg-activity-blue-fill text-activity-blue-ink">
                <Icon name="agent/agent" />
              </span>
              <span className="truncate">工程 Agent</span>
            </div>
            <WorkbenchPicker newUnbound={!sessionId && !scope && !cad && !cadInvalid} />
          </div>
        </header>
        {cadState && <div className="mx-auto w-full max-w-4xl shrink-0 px-6 pt-2">{cadState}</div>}
        {scope && <ProjectContext scope={scope} project={project.data} error={project.error?.message} stale={stale} blocked={blocked} savedSession={Boolean(sessionId)} />}
        <Thread notice={notice} scoped={Boolean(scope)} blocked={blocked} />
      </section>
    </EngineeringCanvasLayout>
  </AssistantRuntimeProvider>;
}

function ProjectDraft({ prompt }: { prompt: string }) {
  const aui = useAui();
  useEffect(() => {
    if (!aui.composer().getState().text) aui.composer().setText(prompt);
  }, [aui, prompt]);
  return null;
}
