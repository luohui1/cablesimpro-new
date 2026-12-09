// Render only observable tool events. Action icons identify the operation; state and time stay separate.
import { useState } from 'react';
import type { ChatStep, StepStatus } from '@shared/types';
import { RunActivity, type RunActivityStatus } from '@/components/ui/stream-activity';
import {
  TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceDescription, TraceIcon, TraceLine, TraceTitle,
} from '@/components/ui/trace';
import { Icon } from '@/kit/icon';
import { toolAction, type ToolActionFamily } from './tool-icons';

const states = {
  running: { text: '进行中', icon: 'status/pending', trace: undefined, activity: 'running' },
  waiting_review: { text: '待审阅', icon: 'agent/proposal', trace: 'waiting', activity: 'requires-action' },
  done: { text: '已完成', icon: 'action/check', trace: undefined, activity: 'complete' },
  failed: { text: '未完成', icon: 'status/error', trace: 'error', activity: 'error' },
  rejected: { text: '已拒绝', icon: 'agent/reject', trace: 'error', activity: 'incomplete' },
  interrupted: { text: '已中止', icon: 'action/minus', trace: 'pending', activity: 'cancelled' },
} as const satisfies Record<StepStatus, {
  text: string; icon: string; trace: 'waiting' | 'error' | 'pending' | undefined; activity: RunActivityStatus;
}>;

const families = {
  read: '读取', compute: '计算', visualize: '查看与对比', change: '变更', deliver: '交付', other: '工具',
} satisfies Record<ToolActionFamily, string>;

// A tinted face identifies the tool family. Progress and failures still use their own labels and glyphs.
const familyColor = {
  read: 'bg-activity-blue-fill text-activity-blue-ink',
  compute: 'bg-copper-fill text-copper-strong',
  visualize: 'bg-activity-teal-fill text-activity-teal-ink',
  change: 'bg-subtle text-activity-blue-ink',
  deliver: 'bg-subtle text-ink',
  other: 'bg-subtle text-ink-2',
} satisfies Record<ToolActionFamily, string>;

function ToolActionChip({ tool, active = false }: { tool: string; active?: boolean }) {
  const { icon, family } = toolAction(tool);
  return <TraceIcon title={families[family]} data-tool-family={family}
    className={`size-6 rounded-md ${familyColor[family]} ${active ? 'ring-1 ring-inset ring-activity-blue-line' : ''}`}>
    <Icon name={icon} className="size-4" data-tool-action-icon />
  </TraceIcon>;
}

const hasTiming = (ms?: number): ms is number => typeof ms === 'number' && Number.isFinite(ms) && ms >= 0;

function timing(ms?: number) {
  if (!hasTiming(ms)) return '';
  return ms < 1000 ? `${Math.round(ms)} 毫秒` : `${(ms / 1000).toFixed(ms >= 10_000 ? 0 : 1)} 秒`;
}

// Accepted proposals keep their failure reason on the real approval card instead of repeating it here.
const reasonOf = (step: ChatStep) => step.proposal?.status === 'accepted' ? undefined : step.reason;

function ToolCall({ step }: { step: ChatStep }) {
  const state = states[step.status];
  const elapsed = timing(step.duration_ms);
  const reason = reasonOf(step);
  const notes = step.notes ?? [];
  const family = families[toolAction(step.tool).family];
  const head = <TraceLine status={state.trace} className="min-h-7 max-w-full flex-wrap gap-y-0">
    <ToolActionChip tool={step.tool} active={step.status === 'running'} />
    <TraceTitle title={[step.label, step.target].filter(Boolean).join(' · ')} className="flex-1 text-ink">
      <span className="font-medium">{step.label}</span>{step.target && <span className="ms-2 text-ink-2">{step.target}</span>}
      <span className="ms-2 text-xs text-ink-2">{family}</span>
    </TraceTitle>
    <TraceDescription className="inline-flex items-center gap-1 text-xs">
      <Icon name={state.icon} className="size-3" />
      {state.text}{elapsed && ` · ${elapsed}`}
    </TraceDescription>
  </TraceLine>;
  if (!reason && !notes.length) return <div data-step={step.status}>{head}</div>;
  return <TraceCollapsible defaultOpen={Boolean(reason)} data-step={step.status}>
    <TraceCollapsibleTrigger>{head}</TraceCollapsibleTrigger>
    <TraceCollapsibleContent>
      {reason && <p className="m-0 text-sm text-error">{reason}</p>}
      {notes.length > 0 && <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
        {notes.map((note, index) => <li key={index}>{note}</li>)}
      </ul>}
    </TraceCollapsibleContent>
  </TraceCollapsible>;
}

function activitySummary(steps: readonly [ChatStep, ...ChatStep[]]) {
  const waiting = steps.find(step => step.status === 'waiting_review');
  if (waiting) return { step: waiting, title: `等你审阅：${waiting.label}` };
  const running = steps.find(step => step.status === 'running');
  if (running) return { step: running, title: /^(正在|已|未|等待|待|准备)/.test(running.label) ? running.label : `正在${running.label}` };
  const last = steps.at(-1) ?? steps[0];
  if (last.status !== 'done') return {
    step: last, title: `${last.label} · ${states[last.status].text}`, detail: timing(last.duration_ms), reason: reasonOf(last),
  };
  const done = steps.filter(step => step.status === 'done').length;
  const skipped = steps.length - done;
  const elapsed = steps.every(step => hasTiming(step.duration_ms)) ? timing(steps.reduce((sum, step) => sum + (step.duration_ms ?? 0), 0)) : '';
  if (steps.length === 1) return { step: last, title: last.label, detail: ['已完成', elapsed].filter(Boolean).join(' · ') };
  return { step: last, title: skipped ? `完成 ${done} 步，${skipped} 步未完成` : `调用了 ${done} 项工具`,
    detail: elapsed && `步骤合计 ${elapsed}`, grouped: true };
}

export function ToolActivity({ steps }: { steps: readonly ChatStep[] }) {
  const [open, setOpen] = useState(false);
  const [first, ...rest] = steps;
  if (!first) return null;
  const line = activitySummary([first, ...rest]);
  // Grouped summaries prioritize different action families instead of repeating equivalent glyphs.
  const tools = [line.step.tool];
  if (line.grouped) {
    const seen = new Set([toolAction(line.step.tool).family]);
    for (const step of steps) {
      if (tools.length === 3) break;
      const family = toolAction(step.tool).family;
      if (seen.has(family)) continue;
      seen.add(family);
      tools.push(step.tool);
    }
    tools.reverse();
  }
  return <section aria-label="工具执行" data-steps={steps.length} className="min-w-0">
    <RunActivity status={states[line.step.status].activity} statusLabel={line.title} durationLabel={line.detail || undefined}
      leading={<span className="flex shrink-0 items-center gap-1">{tools.map(tool => <ToolActionChip key={tool} tool={tool} active={line.step.status === 'running'} />)}</span>} open={open} onOpenChange={setOpen}
      entries={steps.map(step => ({ id: step.id, kind: 'tool', content: <ToolCall step={step} /> }))}
      attention={!open && line.reason && <p className="m-0 mt-1 ps-8 text-sm text-error">{line.reason}</p>} />
  </section>;
}
