// The chat adapter deduplicates result cards; the tool display is independent of assistant-ui.
import { useAuiState } from '@assistant-ui/react';
import type { ChatStep } from '@shared/types';
import { StepCards } from './cards';
import { ToolActivity } from './tool-activity';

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
    <ToolActivity steps={steps} />
    {steps.map(step => <StepCards key={step.id} step={repeated.has(step.id) ? { ...step, card: undefined } : step} />)}
  </>;
}
