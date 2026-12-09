// The conversation, put together from assistant-ui's primitives, which hold the behaviour (scrolling, the composer, suggestions, copy and
// retry, the attachments), and the kit's parts, which hold the look. Nothing here is styled: what the agent did arrives as steps and
// cards (steps.tsx), what it wrote as Markdown (markdown.tsx).
import {
  ActionBarPrimitive, AttachmentPrimitive, AuiIf, ComposerPrimitive, ErrorPrimitive, MessagePrimitive, SuggestionPrimitive, ThreadPrimitive,
  groupPartByType, useAui, useAuiState, type AssistantState,
} from '@assistant-ui/react';
import { useEffect, type ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Item, ItemContent, ItemDescription, ItemMedia } from '@/components/ui/item';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { ChatNotice, TaskStarter } from '@/kit/chat/empty';
import { ComposerAttach, ComposerBar, ComposerFrame, ComposerSend, ComposerStop, FileChip, composerInputClass } from '@/kit/chat/composer';
import { AssistantMessage, ThreadColumn, Typing, UserMessage, threadViewportClass } from '@/kit/chat/messages';
import { Icon, ProductMark } from '@/kit/icon';
import { MarkdownText } from './markdown';
import { ALL_STARTERS } from './starters';
import { StepGroup } from './steps';

// A thread with nothing in it yet shows the welcome and the starting tasks; a thread that is still fetching its history shows neither.
const isNewChatView = (state: AssistantState) => state.thread.messages.length === 0 && (!state.thread.isLoading || state.threads.isLoading);
const isHistoryLoadingView = (state: AssistantState) => state.thread.messages.length === 0 && state.thread.isLoading && !state.threads.isLoading;

export function Thread({ notice, scoped = false, blocked = false }: { notice?: ReactNode; scoped?: boolean; blocked?: boolean }) {
  const empty = useAuiState(isNewChatView);
  return <ThreadPrimitive.Root className="relative flex min-h-0 flex-1 flex-col bg-surface">
    <ThreadPrimitive.Viewport turnAnchor="top" scrollToBottomOnInitialize={false} scrollToBottomOnThreadSwitch={false}
      className={`${threadViewportClass} overscroll-contain`}>
      {empty
        ? <ThreadColumn className="my-auto max-w-3xl gap-5 px-3 py-5 sm:px-6 sm:py-8">
          <Welcome scoped={scoped} />
          {!scoped && <div className="mx-auto grid w-full max-w-2xl grid-cols-1 gap-2 sm:grid-cols-2" aria-label="示例任务">
            <Starters first={0} count={ALL_STARTERS.length} disabled={blocked} />
          </div>}
        </ThreadColumn>
        : <>
          <OpenAtLatestTurn />
          <ThreadColumn className="max-w-4xl px-3 pb-5 sm:px-6">
            <AuiIf condition={isHistoryLoadingView}>
              <div role="status" aria-label="正在打开对话" className="flex flex-col gap-4 py-10">
                <Skeleton className="ml-auto h-12 w-2/5 rounded-2xl motion-reduce:animate-none" />
                <Skeleton className="h-32 w-full rounded-card motion-reduce:animate-none" />
              </div>
            </AuiIf>
            <ThreadPrimitive.Messages>{() => <ThreadMessage />}</ThreadPrimitive.Messages>
          </ThreadColumn>
        </>}
    </ThreadPrimitive.Viewport>
    <div className="shrink-0 bg-surface pb-3 sm:pb-5">
      <ThreadColumn className="relative max-w-4xl gap-2 px-3 pt-2 sm:px-6">
        {notice}
        {!empty && <ThreadPrimitive.ScrollToBottom render={<Button variant="outline" size="icon-sm" aria-label="回到最新"
          className="absolute -top-10 left-1/2 z-10 -translate-x-1/2 rounded-full bg-surface shadow-menu disabled:invisible motion-reduce:transition-none" />}>
          <Icon name="action/arrow-down" />
        </ThreadPrimitive.ScrollToBottom>}
        <Composer placeholder={empty ? undefined : '接着交办，或追问这条结果'} blocked={blocked} scoped={scoped} />
      </ThreadColumn>
    </div>
  </ThreadPrimitive.Root>;
}

function Welcome({ scoped }: { scoped: boolean }) {
  return <section className="mx-auto flex max-w-xl flex-col items-center gap-3 text-center motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-300">
    <Item variant="outline" className="w-fit rounded-full bg-surface p-2"><ItemMedia><ProductMark className="size-6" /></ItemMedia></Item>
    <h1 className="m-0 text-display text-ink">{scoped ? '围绕当前工程继续' : '今天要处理哪款电缆？'}</h1>
    <Item size="sm" className="justify-center p-0"><ItemContent>
      <ItemDescription className="line-clamp-none text-center">{scoped
        ? '校核当前输入，比较保存结果，或提出修改。'
        : '从一份结构表出发，核对标准、计算载流量，或准备交付资料。'}</ItemDescription>
    </ItemContent></Item>
  </section>;
}

/** A conversation that is opened shows its latest turn from the person's words on: the ask, then what came of it, nothing cut off above.
 *  The history arrives after the page is mounted, so this waits for it; each message carries its own space above it, so the turn at the
 *  top of the page still has air above its first line. */
function OpenAtLatestTurn() {
  const loaded = useAuiState(state => state.thread.messages.length > 0 && !state.thread.isLoading);
  useEffect(() => {
    if (!loaded) return;
    const turns = document.querySelectorAll('[data-turn-start]');
    turns[turns.length - 1]?.scrollIntoView({ block: 'start' });
  }, [loaded]);
  return null;
}

// ---- The empty page ----

/** The starting tasks of one group, each a task starter that sends its prompt when clicked. */
function Starters({ first, count, disabled }: { first: number; count: number; disabled: boolean }) {
  return <>{Array.from({ length: count }, (_, offset) => <ThreadPrimitive.SuggestionByIndex key={first + offset} index={first + offset} components={{ Suggestion: disabled ? DisabledStarter : Starter }} />)}</>;
}

function DisabledStarter() { return <Starter disabled />; }

function Starter({ disabled = false }: { disabled?: boolean }) {
  const title = useAuiState(state => state.suggestion.title);
  const task = ALL_STARTERS.find(item => item.title === title);
  if (!task) return null;
  return <SuggestionPrimitive.Trigger disabled={disabled} send render={<TaskStarter className="h-full rounded-2xl border border-line bg-surface motion-reduce:transition-none" icon={task.icon} title={task.title} result={task.result} />} />;
}

// ---- The composer ----

function Composer({ placeholder, blocked, scoped }: { placeholder?: string; blocked: boolean; scoped: boolean }) {
  const hint = placeholder ?? (scoped ? '询问当前工程，或从上方选择一个任务' : '交办一件事，或把 Excel、CSV 结构表拖到这里');
  return <ComposerPrimitive.Root>
    <ComposerPrimitive.AttachmentDropzone disabled={blocked || scoped} render={<ComposerFrame className="gap-1 rounded-composer border-line px-3 pb-2 transition-shadow hover:shadow-menu motion-reduce:transition-none" />}>
      <div className="flex w-full flex-row flex-wrap items-center gap-2 px-1 empty:hidden">
        <ComposerPrimitive.Attachments>{() => <ComposerChip />}</ComposerPrimitive.Attachments>
      </div>
      <ComposerPrimitive.Input className={composerInputClass} placeholder={hint} rows={1} disabled={blocked} enterKeyHint="send" aria-label="给 Agent 的消息" />
      <ComposerBar
        start={scoped
          ? <Badge variant="outline" className="h-auto whitespace-normal" title="已配置的模型可能收到工程资料。"><Icon name="agent/proposal" data-icon="inline-start" />修改需审批</Badge>
          : <ComposerPrimitive.AddAttachment disabled={blocked} render={<ComposerAttach />} />}
        end={<>
          <AuiIf condition={state => state.thread.isRunning && state.thread.capabilities.cancel}><ComposerPrimitive.Cancel render={<ComposerStop />} /></AuiIf>
          <ComposerPrimitive.Send render={<ComposerSend className="bg-ink text-surface hover:bg-ink-2 disabled:bg-subtle disabled:text-ink-2" title="发送；任务进行中发送会在当前一步做完后插话" />} />
        </>} />
    </ComposerPrimitive.AttachmentDropzone>
  </ComposerPrimitive.Root>;
}

/** A table waiting to be sent with the message: uploaded when the message goes, removable until then. */
function ComposerChip() {
  const aui = useAui();
  const name = useAuiState(state => state.attachment.name);
  const status = useAuiState(state => state.attachment.status.type);
  return <AttachmentPrimitive.Root render={<span className="inline-flex" />}>
    <FileChip name={name} state={status === 'running' ? 'uploading' : status === 'incomplete' ? 'error' : 'done'} onRemove={() => aui.attachment().remove()} />
  </AttachmentPrimitive.Root>;
}

// ---- Messages ----

function ThreadMessage() {
  const role = useAuiState(state => state.message.role);
  return role === 'user' ? <PersonMessage /> : <AgentMessage />;
}

function PersonMessage() {
  // A message sent while the agent was busy waits for the current step; say so, so it is not mistaken for ignored.
  const queued = useAuiState(state => Boolean(state.message.metadata.custom?.queued));
  const hasFiles = useAuiState(state => (state.message.attachments?.length ?? 0) > 0);
  return <MessagePrimitive.Root data-turn-start className="pt-6 sm:pt-8">
    <UserMessage attachments={hasFiles ? <MessagePrimitive.Attachments>{() => <SentChip />}</MessagePrimitive.Attachments> : undefined}>
      <MessagePrimitive.Parts />
      {queued && <Badge variant="outline">排队中，当前一步做完后处理</Badge>}
    </UserMessage>
  </MessagePrimitive.Root>;
}

function SentChip() {
  const name = useAuiState(state => state.attachment.name);
  return <AttachmentPrimitive.Root render={<span className="inline-flex" />}><FileChip name={name} /></AttachmentPrimitive.Root>;
}

function AgentMessage() {
  return <MessagePrimitive.Root className="pt-6 sm:pt-8">
    <AssistantMessage className="gap-3">
      {/* Adjacent tool calls are one stretch of work: one line for them, then their proposals and cards. */}
      <MessagePrimitive.GroupedParts groupBy={groupPartByType({ 'tool-call': ['group-steps'] })}>
        {({ part }) => {
          switch (part.type) {
            case 'group-steps': return <StepGroup indices={part.indices} />;
            case 'text': return <div className="min-w-0 rounded-2xl border border-line bg-surface px-4 py-3"><MarkdownText /></div>;
            case 'tool-call': return <></>;
            case 'indicator': return <div className="flex w-fit rounded-full border border-line bg-surface px-3"><Typing /></div>;
            default: return null;
          }
        }}
      </MessagePrimitive.GroupedParts>
      <MessagePrimitive.Error><ChatNotice tone="error"><ErrorPrimitive.Message /></ChatNotice></MessagePrimitive.Error>
      <ActionBarPrimitive.Root hideWhenRunning autohide="not-last" className="flex w-fit gap-1 rounded-full bg-canvas px-1">
        <ActionBarPrimitive.Copy render={<Button variant="ghost" size="icon-sm" aria-label="复制" title="复制" />}>
          <AuiIf condition={state => state.message.isCopied}><Icon name="action/check" /></AuiIf>
          <AuiIf condition={state => !state.message.isCopied}><Icon name="action/copy" /></AuiIf>
        </ActionBarPrimitive.Copy>
        {/* Only an answer that broke off (an error, a stop) can be asked again; a good one is not offered a second draw. */}
        <AuiIf condition={state => state.message.status?.type === 'incomplete'}>
          <ActionBarPrimitive.Reload render={<Button variant="ghost" size="icon-sm" aria-label="重试" title="重试：再发一遍上一个请求" />}><Icon name="agent/retry" /></ActionBarPrimitive.Reload>
        </AuiIf>
      </ActionBarPrimitive.Root>
    </AssistantMessage>
  </MessagePrimitive.Root>;
}
