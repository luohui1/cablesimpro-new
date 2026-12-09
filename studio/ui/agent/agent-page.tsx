import { AssistantRuntimeProvider, useAui } from '@assistant-ui/react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { AppFrame } from '@/kit/frame';
import { Icon } from '@/kit/icon';
import { api } from '@/state/api';
import { useChat, useStatus } from '@/state/queries';
import { useAgentRuntime } from './runtime';
import { type AgentSearch, PROJECT_TASKS, projectScope } from './project-draft';
import { ProjectContext } from './project-context';
import { Thread } from './thread';
import { ConversationList } from './thread-list';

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
  const [history, setHistory] = useState(false);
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
    <AppFrame top={null} side={<ConversationList />} className="[&>div>aside]:hidden md:[&>div>aside]:flex [&>div>main]:m-0 [&>div>main]:rounded-none [&>div>main]:border-0 [&>div]:p-0">
      <div className="flex shrink-0 items-center justify-between gap-3 px-3 py-2 md:hidden">
        <span className="text-sm font-medium text-ink">Cable Studio Agent</span>
        <Sheet open={history} onOpenChange={setHistory}>
          <SheetTrigger render={<Button variant="outline" size="sm" />}><Icon name="action/history" data-icon="inline-start" />对话历史</SheetTrigger>
          <SheetContent side="left" aria-label="对话历史" className="motion-reduce:transition-none">
            <SheetHeader><SheetTitle>对话历史</SheetTitle></SheetHeader>
            <div className="min-h-0 flex-1"><ConversationList onSelected={() => setHistory(false)} /></div>
          </SheetContent>
        </Sheet>
      </div>
      {scope && <ProjectContext scope={scope} project={project.data} error={project.error?.message} stale={stale} blocked={blocked} savedSession={Boolean(sessionId)} />}
      <Thread notice={notice} scoped={Boolean(scope)} blocked={blocked} />
    </AppFrame>
  </AssistantRuntimeProvider>;
}

function ProjectDraft({ prompt }: { prompt: string }) {
  const aui = useAui();
  useEffect(() => {
    if (!aui.composer().getState().text) aui.composer().setText(prompt);
  }, [aui, prompt]);
  return null;
}
