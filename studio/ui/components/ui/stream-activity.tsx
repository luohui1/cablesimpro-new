/*
MIT License

Copyright (c) 2026 AgentbaseAI Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

*/
// Adapted from assistant-ui Elements Base Nova:
// https://r.assistant-ui.com/styles/base-nova/elements-thinking-indicator.json
// https://r.assistant-ui.com/styles/base-nova/elements-run-activity.json
// The Studio already has the Base UI collapsible wrapper and shimmer utility.
import type { ComponentProps, ReactNode } from 'react';
import { ChevronRightIcon } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';

export function ThinkingIndicator({
  label, elapsed, className, ...props
}: Omit<ComponentProps<'div'>, 'children' | 'label' | 'elapsed'> & { label: string; elapsed?: string }) {
  return <div data-slot="thinking-indicator" className={cn('flex min-w-0 items-center gap-2 text-sm text-ink-2', className)} {...props}>
    <span aria-hidden="true" className="size-1 shrink-0 rounded-full bg-agent motion-safe:animate-pulse" />
    <span key={label} className="min-w-0 truncate motion-safe:shimmer">{label}</span>
    {elapsed !== undefined && <span className="shrink-0 font-mono text-xs tabular-nums">{elapsed}</span>}
  </div>;
}

export type RunActivityStatus = 'running' | 'requires-action' | 'complete' | 'cancelled' | 'incomplete' | 'error';

export type RunActivityEntry = {
  id: string;
  kind: 'commentary' | 'tool';
  content: ReactNode;
};

type RunActivityProps = {
  status: RunActivityStatus;
  statusLabel: string;
  leading?: ReactNode;
  /** Formatted from persisted tool timing, not a synthetic timer. */
  durationLabel?: ReactNode;
  entries: readonly RunActivityEntry[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Pending decisions and error recovery remain outside the disclosure. */
  attention?: ReactNode;
  children?: ReactNode;
  className?: string;
};

export function RunActivity({
  status, statusLabel, leading, durationLabel, entries, open, onOpenChange, attention, children, className,
}: RunActivityProps) {
  // Studio's running statusLabel already names the latest real tool: the upstream second
  // collapsed activity line is deliberately omitted so we do not say it twice.
  const summary = <span className="min-w-0 text-start tabular-nums">
    <span data-slot="run-activity-title" className={status === 'running' ? 'motion-safe:shimmer' : undefined}>{statusLabel}</span>{durationLabel != null && <span className="ml-2 text-xs text-ink-2">{durationLabel}</span>}
  </span>;
  return <div data-slot="run-activity" data-status={status} className={cn('flex min-w-0 flex-col text-ink-2', className)}>
    {entries.length > 0
      ? <Collapsible open={open} onOpenChange={onOpenChange}>
        <CollapsibleTrigger aria-busy={status === 'running'} className={cn(
          'group/trigger flex min-h-7 max-w-full items-center gap-2 rounded-nav px-1 text-start text-sm outline-none hover:bg-subtle hover:text-ink focus-visible:ring-3 focus-visible:ring-ring',
          status === 'requires-action' && 'text-agent', (status === 'error' || status === 'incomplete') && 'text-error',
        )}>
          {leading}
          {summary}
          <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 text-ink-3 transition-transform duration-fast group-aria-expanded/trigger:rotate-90 motion-reduce:transition-none" />
        </CollapsibleTrigger>
        <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-height duration-std data-[ending-style]:h-0 data-[starting-style]:h-0 motion-reduce:transition-none">
          <ol className="my-0 ms-3 flex min-w-0 list-none flex-col gap-2 border-s border-line ps-3 pt-2 pb-1 text-sm wrap-anywhere">
            {entries.map(entry => <li key={entry.id} data-activity-kind={entry.kind}>{entry.content}</li>)}
          </ol>
        </CollapsibleContent>
      </Collapsible>
      : <div className="flex items-center gap-2 py-1 text-sm">{leading}{summary}</div>}
    <span role="status" aria-atomic="true" className="sr-only">
      {statusLabel}{status !== 'running' && durationLabel != null && <> {durationLabel}</>}
    </span>
    {attention}
    {children}
  </div>;
}
