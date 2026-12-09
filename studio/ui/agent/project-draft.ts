// An in-memory handoff to the new Agent composer; it is never sent or persisted by the workbench.
let draft: string | undefined;

export function stageProjectDraft(text: string) {
  draft = text;
}

export function takeProjectDraft() {
  const text = draft;
  draft = undefined;
  return text;
}
