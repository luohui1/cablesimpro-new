// Keep the wait marker about UI-observable work: no model reasoning or synthetic steps.
import { useAuiState } from '@assistant-ui/react';
import type { ChatStep } from '@shared/types';
import { Trace, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace';
import { Icon } from '@/kit/icon';

export function AgentResponseIndicator() {
  const phase = useAuiState(({ message }) => {
    if (message.status?.type !== 'running' || message.metadata.custom?.agentLive !== true) return null;
    let writing = false;
    for (const part of message.parts) {
      if (part.type === 'tool-call') {
        const result = part.result as ChatStep | undefined;
        if (result?.type === 'step' && (result.status === 'running' || result.status === 'waiting_review')) return null;
      }
      if (part.type === 'text' && part.text.trim()) writing = true;
    }
    return writing ? '正在输出' : '等待响应';
  });
  if (!phase) return null;
  return <Trace className="w-fit max-w-full motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200"
    data-agent-response role="status" aria-live="polite" aria-atomic="true">
    <TraceLine status="running" className="rounded-full border border-line bg-surface px-3 py-1">
      <TraceIcon><Icon name="status/pending" /></TraceIcon>
      <TraceTitle>{phase}</TraceTitle>
    </TraceLine>
  </Trace>;
}
