// Agent execution events only: the native host owns each status, diagnostic and duration.
import { useAuiState } from '@assistant-ui/react';
import { useState, type ReactNode } from 'react';
import type { ChatStep, StepStatus } from '@shared/types';
import {
  Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceDescription, TraceIcon, TraceLine, TraceTitle,
} from '@/components/ui/trace';
import { Icon, Spinner } from '@/kit/icon';
import { StepCards } from './cards';

const status = {
  running: 'running', waiting_review: 'waiting', done: undefined, failed: 'error', rejected: 'error', interrupted: 'pending',
} as const satisfies Record<StepStatus, 'running' | 'waiting' | 'error' | 'pending' | undefined>;

const stateLabel: Record<StepStatus, string> = {
  running: '进行中', waiting_review: '待审阅', done: '完成', failed: '未完成', rejected: '已拒绝', interrupted: '已中止',
};

const stepIcon = (state: StepStatus) => state === 'running' ? <Spinner /> : <Icon name={{
  done: 'action/check', waiting_review: 'agent/proposal', failed: 'status/error', rejected: 'agent/reject', interrupted: 'action/minus',
}[state]} />;

const hasTiming = (value?: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

function timing(ms?: number) {
  if (!hasTiming(ms)) return '';
  return ms < 1000 ? `${Math.round(ms)} 毫秒` : `${(ms / 1000).toFixed(ms >= 10_000 ? 0 : 1)} 秒`;
}

// Accepted proposals keep their failure reason on the real approval card instead of repeating it here.
const reasonOf = (step: ChatStep) => step.proposal?.status === 'accepted' ? undefined : step.reason;

function TraceStep({ step }: { step: ChatStep }) {
  const elapsed = timing(step.duration_ms);
  const reason = reasonOf(step);
  const notes = step.notes ?? [];
  const head = <TraceLine status={status[step.status]}>
    <TraceIcon>{stepIcon(step.status)}</TraceIcon>
    <TraceTitle title={[step.label, step.target].filter(Boolean).join(' · ')}>
      <span className="font-medium">{step.label}</span>{step.target && <span className="ml-2">{step.target}</span>}
    </TraceTitle>
    <TraceDescription>{stateLabel[step.status]}{elapsed && ` · ${elapsed}`}</TraceDescription>
  </TraceLine>;
  if (!reason && !notes.length) return <div data-step={step.status}>{head}</div>;
  return <TraceCollapsible defaultOpen={Boolean(reason)} data-step={step.status}>
    <TraceCollapsibleTrigger>{head}</TraceCollapsibleTrigger>
    <TraceCollapsibleContent>
      {reason && <p className="m-0 text-sm text-error">{reason}</p>}
      {!!notes.length && <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
        {notes.map((note, index) => <li key={index}>{note}</li>)}
      </ul>}
    </TraceCollapsibleContent>
  </TraceCollapsible>;
}

function traceSummary(steps: ChatStep[]): { state: StepStatus; title: ReactNode; detail?: string; reason?: string } {
  const waiting = steps.find(step => step.status === 'waiting_review');
  if (waiting) return { state: waiting.status, title: `等你审阅：${waiting.label}` };
  const running = steps.find(step => step.status === 'running');
  if (running) return { state: running.status, title: running.label, detail: `第 ${steps.indexOf(running) + 1} 步 · 进行中` };
  const last = steps.at(-1)!;
  if (last.status === 'interrupted') return { state: last.status, title: '已中止', detail: timing(last.duration_ms), reason: reasonOf(last) };
  if (last.status === 'failed' || last.status === 'rejected') {
    return { state: last.status, title: `${last.label}${last.status === 'failed' ? '没有完成' : '被拒绝'}`,
      detail: timing(last.duration_ms), reason: reasonOf(last) };
  }
  const done = steps.filter(step => step.status === 'done').length;
  const skipped = steps.length - done;
  const elapsed = steps.every(step => hasTiming(step.duration_ms)) ? timing(steps.reduce((sum, step) => sum + (step.duration_ms ?? 0), 0)) : '';
  return { state: 'done', title: skipped ? `完成 ${done} 步，${skipped} 步未完成` : `完成 ${done} 步`,
    detail: elapsed && (steps.length > 1 ? `步骤合计 ${elapsed}` : elapsed) };
}

function ExecutionTrace({ steps }: { steps: ChatStep[] }) {
  const [preferred, setPreferred] = useState<boolean>();
  const line = traceSummary(steps);
  // A single status row already tells the whole story; expand active groups only when there are other steps to see.
  const open = preferred ?? (steps.length > 1 && (line.state === 'running' || line.state === 'waiting_review'));
  return <section aria-label="工具执行" className="min-w-0 rounded-lg border border-line bg-canvas px-3 py-2">
    <Trace data-steps={steps.length}>
      <TraceCollapsible open={open} onOpenChange={setPreferred}>
        <TraceCollapsibleTrigger className="min-h-7">
          <TraceLine status={status[line.state]}>
            <TraceIcon>{stepIcon(line.state)}</TraceIcon>
            <TraceTitle className="font-medium" aria-live="polite">{line.title}</TraceTitle>
            {line.detail && <TraceDescription>{line.detail}</TraceDescription>}
          </TraceLine>
        </TraceCollapsibleTrigger>
        {!open && line.reason && <p className="m-0 mt-1 pl-6 text-sm text-error">{line.reason}</p>}
        <TraceCollapsibleContent>
          <Trace>{steps.map(step => <TraceStep key={step.id} step={step} />)}</Trace>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  </section>;
}

/** The steps whose button to the workbench only repeats a way there the answer already offered: a change that was made offers its object,
 *  a result card carries its own button, and the agent opening that same object right after offers it again. */
function repeatedOpens(parts: readonly unknown[]): Set<string> {
  const offered = new Set<string>();
  const repeated = new Set<string>();
  for (const part of parts) {
    const step = (part as { result?: ChatStep }).result;
    if (step?.type !== 'step' || step.status !== 'done' || !step.card || !('href' in step.card) || !step.card.href) continue;
    if (step.card.kind === 'model3d') continue; // its buttons come only once the solid is built: no promise of a way there
    if (step.card.kind === 'open' && offered.has(step.card.href)) repeated.add(step.id);
    else offered.add(step.card.href);
  }
  return repeated;
}

/** A request to show a saved run as a chart/table replaces the default result for that run in this reply. */
function repeatedRuns(parts: readonly unknown[]): Set<string> {
  const rendered = new Set<string>();
  const repeated = new Set<string>();
  const runs = parts.flatMap(part => {
    const step = (part as { result?: ChatStep }).result;
    return step?.type === 'step' && step.status === 'done' && step.card?.kind === 'run' ? [{ id: step.id, card: step.card }] : [];
  });
  const chosen = new Set(runs.filter(({ card }) => card.presentation).map(({ card }) => `${card.project}/${card.run}`));
  for (const { id, card } of runs) {
    const run = `${card.project}/${card.run}`;
    const key = `${run}/${card.presentation ?? 'overview'}`;
    if ((!card.presentation && chosen.has(run)) || rendered.has(key)) repeated.add(id);
    else rendered.add(key);
  }
  return repeated;
}

export function StepGroup({ indices }: { indices: readonly number[] }) {
  const parts = useAuiState(state => state.message.parts);
  const steps = indices.flatMap(index => {
    const result = (parts[index] as { result?: ChatStep } | undefined)?.result;
    return result?.type === 'step' ? [result] : [];
  });
  if (!steps.length) return null;
  const repeated = new Set([...repeatedOpens(parts), ...repeatedRuns(parts)]);
  return <>
    <ExecutionTrace steps={steps} />
    {steps.map(step => <StepCards key={step.id} step={repeated.has(step.id) ? { ...step, card: undefined } : step} />)}
  </>;
}
