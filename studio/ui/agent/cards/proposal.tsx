// A change the agent proposes, as the kit's card: what would change, and the decision. The decision is the person's; this component
// only carries it to the host. A change that was accepted and then not made is not shown as one that took effect.
import { useAuiState } from '@assistant-ui/react';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import type { ChatStep, Proposal } from '@shared/types';
import { ProposalCard, RefusalCard, type ProposalPhase } from '@/kit/chat/cards';
import { ChatNotice } from '@/kit/chat/empty';
import { Disclosure } from '@/kit/disclosure';
import { queryClient } from '@/state/queries';
import { api } from '@/state/api';

/** The host's title is the operation and, after a dot, what it acts on; an operation with nothing after the dot acts on the step's own target. */
function words(proposal: Proposal, step: ChatStep): { action: string; subject: string } {
  const [action, ...rest] = proposal.title.split(' · ');
  return { action, subject: rest.join(' · ') || step.target || '' };
}

export function ProposalBlock({ proposal, step }: { proposal: Proposal; step: ChatStep }) {
  const session = useAuiState(state => state.threads.mainThreadId);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const decide = useMutation({
    mutationFn: (input: { accept: boolean; note?: string }) => api.decide(proposal.id, input.accept, input.note, session),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['chat', session] }),
  });
  const { action, subject } = words(proposal, step);
  const title = subject ? `${action} · ${subject}` : action;

  // Accepted, and then the host did not make it: the project had moved on, the library had a newer version, or the conversation broke off.
  if (proposal.status === 'accepted' && (step.status === 'failed' || step.status === 'rejected' || step.status === 'interrupted')) {
    const why = step.status === 'interrupted' ? '对话中断了，没有执行' : step.reason ?? '执行时被拒绝';
    return <RefusalCard kind="error" title={title} reason={`已接受，但没有执行：${why}`} />;
  }
  // Accepting the review is not the same as completing the operation.
  const executing = proposal.status === 'accepted' && step.status === 'running';
  const phase: ProposalPhase = proposal.status === 'pending' ? (rejecting ? 'rejecting' : 'pending') : proposal.status;
  return <>
    <ProposalCard proposalId={proposal.id} action={action} subject={subject} phase={phase} busy={decide.isPending || executing || !session} collapseChangesAfter={8}
      changes={proposal.changes.map((change, index) => ({ id: `${index}/${change.part}/${change.field}`, label: change.label, before: change.before, after: change.after }))}
      consequence={<>
        {proposal.issue && <p className="m-0 text-error">变更后的输入无法校核：{proposal.issue.message}</p>}
        {proposal.checks?.length ? <ul className="m-0 list-disc space-y-1 pl-4">{proposal.checks.map((check, index) => <li key={index}>{check}</li>)}</ul> : null}
        {proposal.assumptions?.length ? <Disclosure title="方法适用范围与限制">
          <ul className="m-0 list-disc space-y-1 pr-3 pb-2 pl-6">{proposal.assumptions.map((limit, index) => <li key={index}>{limit}</li>)}</ul>
        </Disclosure> : null}
        <p className="m-0 text-sm text-ink-2">接受后才执行。是否写入成功以执行结果为准。</p>
      </>}
      note={proposal.status === 'rejected' ? proposal.note : note} onNoteChange={setNote}
      onAccept={() => decide.mutate({ accept: true })} onReject={() => setRejecting(true)} onCancelReject={() => setRejecting(false)}
      onConfirmReject={() => decide.mutate({ accept: false, note: note.trim() || undefined })} />
    {executing && <p role="status" className="m-0 text-sm text-ink-2">已接受，正在执行，还未确认写入。</p>}
    {decide.isError && <ChatNotice tone="error">{decide.error.message}</ChatNotice>}
  </>;
}
