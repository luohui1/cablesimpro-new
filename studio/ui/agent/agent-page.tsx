import { AssistantRuntimeProvider, useAui } from '@assistant-ui/react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect } from 'react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Icon } from '@/kit/icon';
import { api } from '@/state/api';
import { useChat, useStatus } from '@/state/queries';
import { useAgentRuntime } from './runtime';
import { type AgentSearch, PROJECT_TASKS, projectScope } from './project-draft';
import { ProjectContext } from './project-context';
import { Thread } from './thread';
import { WorkbenchModelDraft, WorkbenchPicker } from './workbench-picker';

export function AgentPage({ sessionId, search = {} }: { sessionId?: string; search?: AgentSearch }) {
  const chat = useChat(sessionId);
  const scope = sessionId ? chat.data?.scope : projectScope(search);
  const project = useQuery({
    queryKey: ['project', scope?.projectId],
    queryFn: () => api.project(scope!.projectId),
    enabled: Boolean(scope),
  });
  const status = useStatus();
  const agent = status.data?.agent;
  const stale = Boolean(scope && project.data && scope.expectedRevision !== project.data.meta.revision);
  const blocked = !agent?.configured || (Boolean(sessionId) && !chat.data) || Boolean(scope && (!project.data || project.isError)) || (!sessionId && stale);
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

  return <AssistantRuntimeProvider runtime={runtime}>
    {!sessionId && search.task && <ProjectDraft prompt={PROJECT_TASKS[search.task].prompt} />}
    {!sessionId && !scope && <WorkbenchModelDraft />}
    <section aria-label="工程 Agent 对话" className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="mx-auto hidden w-full max-w-4xl shrink-0 justify-start px-6 pt-3 md:flex">
        <WorkbenchPicker newUnbound={!sessionId && !scope} />
      </div>
      {scope && <ProjectContext scope={scope} project={project.data} error={project.error?.message} stale={stale} blocked={blocked} savedSession={Boolean(sessionId)} />}
      <Thread notice={notice} scoped={Boolean(scope)} blocked={blocked} />
    </section>
  </AssistantRuntimeProvider>;
}

function ProjectDraft({ prompt }: { prompt: string }) {
  const aui = useAui();
  useEffect(() => {
    if (!aui.composer().getState().text) aui.composer().setText(prompt);
  }, [aui, prompt]);
  return null;
}
