// Only the wait before visible output/tool activity needs its own indicator.
import { useAuiState } from '@assistant-ui/react';
import type { ChatStep } from '@shared/types';
import { ThinkingIndicator } from '@/components/ui/stream-activity';

export function AgentResponseIndicator() {
  const waiting = useAuiState(({ message }) => {
    if (message.status?.type !== 'running' || message.metadata.custom?.agentLive !== true) return false;
    return !message.parts.some(part =>
      (part.type === 'text' && part.text.trim()) ||
      (part.type === 'tool-call' && (part.result as ChatStep | undefined)?.type === 'step'));
  });
  if (!waiting) return null;
  return <ThinkingIndicator label="等待回复" data-agent-response role="status" aria-live="polite" aria-atomic="true" />;
}
