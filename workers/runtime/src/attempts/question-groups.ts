import { hasStageAnswer } from "@harbor/attempt-protocol";
import type { QuestionGroup } from "@harbor/content-model";
import type { AttemptEventEnvelope } from "@harbor/attempt-protocol";
import type { StoredAttemptState } from "./attempt-state-bootstrap";
import { AttemptDurableObjectRequestError } from "./attempt-request-error";

/** Rank blocks by the random rank of their first member. Fixed questions divide movable runs. */
export function blockOrder(
  authored: { id: string; fixed: boolean }[],
  permutation: readonly string[],
  groups: QuestionGroup[],
) {
  const heads = new Map(groups.map((g) => [g.members[0], g.members]));
  const ranks = new Map(permutation.map((id, i) => [id, i]));
  const output: string[] = [],
    run: string[][] = [];
  function flush() {
    output.push(...run.sort((a, b) => ranks.get(a[0])! - ranks.get(b[0])!).flat());
    run.length = 0;
  }
  for (let i = 0; i < authored.length;) {
    const { id, fixed } = authored[i];
    const block = heads.get(id) ?? [id];
    if (
      !block.every(
        (m, j) => m === authored[i + j]?.id && ranks.has(m) && authored[i + j].fixed === fixed,
      )
    )
      throw new AttemptDurableObjectRequestError(409, "Invalid group order");
    if (fixed) {
      flush();
      output.push(...block);
    } else run.push(block);
    i += block.length;
  }
  flush();
  return output;
}
export function stageStatus(groups: QuestionGroup[], locked: string[], id: string) {
  const group = groups.find((g) => g.members.includes(id));
  if (!group) return;
  const index = group.members.indexOf(id);
  const staged = group.mode === "staged";
  return {
    index: index + 1,
    size: group.members.length,
    mode: group.mode,
    locked: locked.includes(id),
    hidden: staged && index > 0 && !locked.includes(group.members[index - 1]),
    next: staged ? group.members[index + 1] : undefined,
  };
}
export function advanceGroup(state: StoredAttemptState, event: AttemptEventEnvelope) {
  const groups = state.questionGroups,
    locked = state.lockedStages ?? [];
  if (!groups?.some((g) => g.mode === "staged")) return {};
  const id = state.currentItemRef.itemId;
  const status = stageStatus(groups, locked, id);
  function deny(): never {
    throw new AttemptDurableObjectRequestError(409, "This stage is locked or unavailable");
  }
  if (event.type === "response.changed") {
    const change = event as AttemptEventEnvelope<"response.changed">;
    const response = change.payload.responseState;
    if (
      status?.next &&
      (!response ||
        typeof response !== "object" ||
        !("itemState" in response) ||
        !response.itemState ||
        typeof response.itemState !== "object" ||
        Array.isArray(response.itemState))
    )
      deny();
    if (
      event.itemRef.itemId !== id ||
      change.payload.responseKey !== id ||
      status?.locked ||
      status?.hidden
    )
      deny();
  }
  if (event.type === "submit.requested" || event.type === "timing.auto-submit.requested") {
    // Never allow a final browser snapshot to overwrite committed or unreleased answers.
    if (
      event.type === "submit.requested" &&
      groups.some(
        (g) => g.mode === "staged" && g.members.slice(0, -1).some((m) => !locked.includes(m)),
      )
    )
      deny();
    return {};
  }
  if (event.type !== "navigation.requested") return {};
  const nav = event as AttemptEventEnvelope<"navigation.requested">;
  const target = nav.payload.targetItemRef.itemId;
  const dest = stageStatus(groups, locked, target);
  if (dest?.locked) deny();
  if (nav.payload.commitStage) {
    if (!status?.next || status.next !== target || status.locked || !dest?.hidden) deny();
    const saved = state.submissionMaterialization.items[id];
    if (!saved) deny();
    const control = state.deliveryPolicy.qtiTiming?.itemRefs.find(
      (ref) => ref.itemId === id,
    )?.itemSessionControl;
    const required =
      (state.policy.accommodations.sessionControl.allow_skipping ?? control?.allowSkipping) ===
      false;
    if (
      (required && !hasStageAnswer(saved.responseVariables)) ||
      ((required || control?.validateResponses) && saved.validationMessages.length)
    )
      deny();
    return { lockedStages: [...locked, id] };
  }
  if (dest?.hidden) deny();
  return {};
}
