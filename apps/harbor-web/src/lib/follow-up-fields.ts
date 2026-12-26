import type { RecordEntry } from "@harbor/attempt-protocol";
export function decisionFields(
  decision: string,
  checkRequired: boolean,
  last?: Pick<RecordEntry, "status" | "check">,
) {
  const needsCheck = checkRequired && !["Waive", "Withdraw"].includes(decision);
  const needsDate = !["Waive", "Withdraw", "Verified", "Reuse evidence"].includes(decision);
  const needsReason =
    decision !== "Release" &&
    (!!last?.check ||
      last?.status !== "Open" ||
      !["Verified", "Unable to observe", "Needs another attempt", "Record check"].includes(
        decision,
      ));
  const needsNext = ["Needs another attempt", "Unable to observe"].includes(decision);
  return { needsCheck, needsDate, needsReason, needsNext };
}
