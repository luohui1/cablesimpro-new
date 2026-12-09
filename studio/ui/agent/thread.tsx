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
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { ChatNotice, TaskStarter } from '@/kit/chat/empty';
import { FileChip } from '@/kit/chat/composer';
import { AssistantMessage, ThreadColumn, UserMessage, threadViewportClass } from '@/kit/chat/messages';
import { Icon, ProductMark } from '@/kit/icon';
import { MarkdownText } from './markdown';
import { AgentResponseIndicator } from './response-indicator';
import { ALL_STARTERS, STARTERS } from './starters';
import { StepGroup } from './steps';

// A thread with nothing in it yet shows the welcome and the starting tasks; a thread that is still fetching its history shows neither.
const isNewChatView = (state: AssistantState) => state.thread.messages.length === 0 && (!state.thread.isLoading || state.threads.isLoading);
const isHistoryLoadingView = (state: AssistantState) => state.thread.messages.length === 0 && state.thread.isLoading && !state.threads.isLoading;

export function Thread({ notice, scoped = false, blocked = false }: { notice?: ReactNode; scoped?: boolean; blocked?: boolean }) {
  const empty = useAuiState(isNewChatView);
  return <ThreadPrimitive.Root className={`relative flex min-h-0 flex-1 flex-col bg-surface ${empty ? 'lg:justify-center lg:overflow-y-auto' : ''}`}>
    <ThreadPrimitive.Viewport turnAnchor="top" scrollToBottomOnInitialize={false} scrollToBottomOnThreadSwitch={false}
      className={`${threadViewportClass} overscroll-contain ${empty ? 'lg:flex-none lg:overflow-visible' : ''}`}>
      {empty
        ? <ThreadColumn className="my-auto max-w-3xl gap-5 px-3 py-5 sm:px-6 sm:py-8 lg:my-0 lg:pb-5">
          <Welcome scoped={scoped} />
          {!scoped && <div className="mx-auto grid w-full max-w-2xl grid-cols-1 gap-2 sm:grid-cols-2 lg:hidden" aria-label="示例任务">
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
    <div className={`shrink-0 bg-surface pb-3 sm:pb-5 ${empty ? 'lg:pb-10' : ''}`}>
      <ThreadColumn className={`relative max-w-4xl gap-2 px-3 pt-2 sm:px-6 ${empty ? 'lg:max-w-3xl lg:gap-3 lg:pt-0' : ''}`}>
        {notice}
        {!empty && <ThreadPrimitive.ScrollToBottom render={<Button variant="outline" size="icon-sm" aria-label="回到最新"
          className="absolute -top-10 left-1/2 z-10 -translate-x-1/2 rounded-full bg-surface shadow-menu disabled:invisible motion-reduce:transition-none" />}>
          <Icon name="action/arrow-down" />
        </ThreadPrimitive.ScrollToBottom>}
        <Composer placeholder={empty ? undefined : '接着交办，或追问这条结果'} blocked={blocked} scoped={scoped} />
        {empty && !scoped && <DesktopStarters disabled={blocked} />}
      </ThreadColumn>
    </div>
  </ThreadPrimitive.Root>;
}

function Welcome({ scoped }: { scoped: boolean }) {
  return <section className="mx-auto flex max-w-xl flex-col items-center gap-3 text-center motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-300">
    <Item variant="outline" className="w-fit rounded-full bg-surface p-2 lg:hidden"><ItemMedia><ProductMark className="size-6" /></ItemMedia></Item>
    <h1 className="m-0 text-display text-ink">{scoped ? '围绕当前工程继续' : '今天要处理哪款电缆？'}</h1>
    <Item size="sm" className="justify-center p-0 lg:hidden"><ItemContent>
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


// Only the two everyday starting points compete with the composer on desktop. The remaining
// suggestions still use the same Assistant UI trigger and exact prompts, grouped by purpose.
const featuredStarters = new Map([
  [STARTERS[0].tasks[0], '导入并核对结构表'],
  [STARTERS[1].tasks[0], '计算直埋载流量'],
]);

function DesktopStarters({ disabled }: { disabled: boolean }) {
  const suggestion = (task: (typeof ALL_STARTERS)[number], featured = false) => <ThreadPrimitive.SuggestionByIndex
    key={task.title}
    index={ALL_STARTERS.indexOf(task)}
    components={{ Suggestion: featured
      ? (disabled ? DisabledFeaturedStarter : FeaturedStarter)
      : (disabled ? DisabledMenuStarter : MenuStarter) }}
  />;
  return <div aria-label="建议任务" className="mx-auto hidden flex-wrap items-center justify-center gap-2 lg:flex">
    {[...featuredStarters.keys()].map(task => suggestion(task, true))}
    <Popover>
      <PopoverTrigger render={<Button variant="ghost" size="sm" className="motion-reduce:transition-none" />}>
        更多示例<Icon name="action/chevron-down" data-icon="inline-end" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 motion-reduce:animate-none">
        <PopoverTitle className="sr-only">更多示例任务</PopoverTitle>
        {STARTERS.map(group => <section key={group.label} aria-label={group.label} className="min-w-0">
          <h2 className="m-0 px-3 py-1 text-xs font-medium text-ink-2">{group.label}</h2>
          {group.tasks.filter(task => !featuredStarters.has(task)).map(task => suggestion(task))}
        </section>)}
      </PopoverContent>
    </Popover>
  </div>;
}

function FeaturedStarter() { return <CompactStarter featured />; }
function DisabledFeaturedStarter() { return <CompactStarter featured disabled />; }
function MenuStarter() { return <CompactStarter />; }
function DisabledMenuStarter() { return <CompactStarter disabled />; }

function CompactStarter({ featured, disabled }: { featured?: boolean; disabled?: boolean }) {
  const title = useAuiState(state => state.suggestion.title);
  const task = ALL_STARTERS.find(item => item.title === title);
  if (!task) return null;
  return <SuggestionPrimitive.Trigger disabled={disabled} send render={<Button
    variant={featured ? 'outline' : 'ghost'} size="sm"
    className={featured ? (task === STARTERS[0].tasks[0]
      ? 'border-transparent bg-agent-fill text-agent-ink hover:bg-agent-fill hover:text-agent-ink motion-reduce:transition-none'
      : 'border-transparent bg-activity-blue-fill text-activity-blue-ink hover:bg-activity-blue-fill hover:text-activity-blue-ink motion-reduce:transition-none')
      : 'h-auto w-full justify-start whitespace-normal py-2 text-left motion-reduce:transition-none'} />}>
    <Icon name={task.icon} data-icon="inline-start" />{featured ? featuredStarters.get(task) : task.title}
  </SuggestionPrimitive.Trigger>;
}

// ---- The composer ----

function Composer({ placeholder, blocked, scoped }: { placeholder?: string; blocked: boolean; scoped: boolean }) {
  const hint = placeholder ?? (scoped ? '输入当前工程的问题或任务' : '交办一件事，或拖入 Excel / CSV 结构表');
  return <ComposerPrimitive.Root>
    <ComposerPrimitive.AttachmentDropzone disabled={blocked || scoped} render={<InputGroup aria-label="Agent 消息编辑器" data-disabled={blocked || undefined}
      className="cursor-text gap-1 rounded-composer bg-surface has-disabled:bg-surface has-disabled:opacity-100 data-[disabled=true]:bg-subtle shadow-composer transition-shadow duration-fast focus-within:border-activity-blue-line focus-within:shadow-menu hover:shadow-menu data-[dragging=true]:border-dashed data-[dragging=true]:border-copper data-[dragging=true]:bg-copper-fill motion-reduce:transition-none" />}>
      <InputGroupAddon align="block-start" className="flex-wrap gap-2 px-3 pt-3 empty:hidden">
        <ComposerPrimitive.Attachments>{() => <ComposerChip />}</ComposerPrimitive.Attachments>
      </InputGroupAddon>
      <ComposerPrimitive.Input render={<InputGroupTextarea className="max-h-48 min-h-12 w-full px-4 pt-3 pb-1 text-prose text-ink motion-reduce:transition-none" />}
        rows={1} submitMode="enter" addAttachmentOnPaste={!blocked && !scoped} disabled={blocked} placeholder={hint} enterKeyHint="send" aria-label="给 Agent 的消息" />
      <InputGroupAddon align="block-end" className="gap-2 px-3 pb-2">
        {scoped
          ? <Badge variant="outline" className="h-auto whitespace-normal" title="已配置的模型可能收到工程资料。"><Icon name="agent/proposal" data-icon="inline-start" />修改需审批</Badge>
          : <ComposerPrimitive.AddAttachment disabled={blocked} render={<InputGroupButton variant="outline" size="icon-sm" className="rounded-full motion-reduce:transition-none" aria-label="附上结构表" title="附上 Excel、CSV 结构表" />}>
            <Icon name="agent/attach" />
          </ComposerPrimitive.AddAttachment>}
        <AuiIf condition={state => state.thread.isRunning}>
          <span role="status" className="hidden text-xs text-ink-2 sm:inline">发送后接着处理</span>
        </AuiIf>
        <div className="ml-auto flex items-center gap-2">
          <AuiIf condition={state => state.thread.isRunning && state.thread.capabilities.cancel}>
            <ComposerPrimitive.Cancel render={<InputGroupButton variant="outline" size="icon-sm" className="rounded-full motion-reduce:transition-none" aria-label="停止" title="停止当前任务" />}>
              <Icon name="run/stop" className="size-3.5 fill-current" />
            </ComposerPrimitive.Cancel>
          </AuiIf>
          <ComposerPrimitive.Send render={<InputGroupButton type="submit" variant="default" size="icon-sm"
            className="rounded-full bg-activity-blue-strong text-activity-blue-on hover:opacity-90 disabled:bg-subtle disabled:text-ink-2 motion-reduce:transition-none" aria-label="发送"
            title="发送；任务进行中发送会在当前一步做完后插话" />}>
            <Icon name="action/arrow-up" />
          </ComposerPrimitive.Send>
        </div>
      </InputGroupAddon>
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
    <UserMessage bubbleClassName="bg-activity-blue-fill" attachments={hasFiles ? <MessagePrimitive.Attachments>{() => <SentChip />}</MessagePrimitive.Attachments> : undefined}>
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
            case 'text': return <MarkdownText />;
            case 'tool-call': return <></>;
            case 'indicator': return <AgentResponseIndicator />;
            default: return null;
          }
        }}
      </MessagePrimitive.GroupedParts>
      <MessagePrimitive.Error><ChatNotice tone="error"><ErrorPrimitive.Message /></ChatNotice></MessagePrimitive.Error>
      <ActionBarPrimitive.Root hideWhenRunning autohide="not-last" className="flex w-fit gap-1">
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
