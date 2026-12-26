import { readQtiResponseSnapshots, type AttemptEventEnvelope } from "@harbor/attempt-protocol";
import type { CheckIssue, CheckSummary, CommitAttemptEventReceipt } from "@harbor/attempt-protocol";
export interface CheckRecord {
  learner_id: string;
  configuration: string;
  device: string;
  reference: string;
  checked_at: string;
  last_ready_at?: string | null;
  issue: CheckIssue | null;
  receipt: string | null;
  help_at: string | null;
  alternative: string | null;
  arranged_by: string | null;
  arranged_at: string | null;
  practice_id: string | null;
}
export function summarize(
  row: CheckRecord | undefined,
  digest: string,
  device?: string,
): CheckSummary {
  const common = {
    checkedAt: row?.checked_at ?? null,
    reference: row?.reference ?? null,
    help: !!row?.help_at,
    configuration: digest.slice(0, 12),
  };
  if (!row) return { ...common, status: "Not checked", issue: null };
  if (row.alternative) return { ...common, status: "Alternative", issue: null };
  const issue =
    row.configuration !== digest
      ? "configuration"
      : device !== undefined && row.device !== device && row.issue !== "storage"
        ? "device"
        : row.issue;
  if (issue) return { ...common, status: "Needs attention", issue };
  return row.receipt
    ? { ...common, status: "Ready", issue: null }
    : { ...common, status: "In progress", issue: "submission" };
}
export function readCheck(db: D1Database, id: string, learner: string) {
  return db
    .prepare("SELECT * FROM readiness_checks WHERE assignment_id=? AND learner_id=?")
    .bind(id, learner)
    .first<CheckRecord>();
}
export async function recordCheck(
  db: D1Database,
  id: string,
  learner: string,
  digest: string,
  device: string,
  issue: CheckIssue | null,
  attempt: string | null = null,
) {
  const ref = "RC-" + crypto.randomUUID().slice(0, 12).toUpperCase();
  await db
    .prepare(`INSERT INTO readiness_checks(assignment_id,learner_id,configuration,device,reference,checked_at,issue,practice_id)
 VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(assignment_id,learner_id) DO UPDATE SET
 configuration=excluded.configuration,device=excluded.device,checked_at=excluded.checked_at,issue=excluded.issue,practice_id=excluded.practice_id,receipt=NULL,saved_at=NULL`)
    .bind(id, learner, digest, device, ref, new Date().toISOString(), issue, attempt)
    .run();
}
// This runs only for a receipt returned by the attempt coordinator. A browser
// cannot promote a check to Ready by posting a status or a local submission.
export async function confirmPractice(
  db: D1Database,
  event: AttemptEventEnvelope,
  receipt: CommitAttemptEventReceipt,
) {
  if (event.type === "response.changed" && "responseState" in event.payload) {
    const state = event.payload.responseState;
    if (!state || typeof state !== "object" || !("itemState" in state)) return;
    const answer = readQtiResponseSnapshots(state.itemState).find(
      (r) => r.identifier === "RESPONSE",
    )?.value;
    // Navigation also checkpoints unanswered items. Only a saved shape counts.
    if (answer !== "A" && answer !== "B") return;
    await db
      .prepare("UPDATE readiness_checks SET saved_at=? WHERE practice_id=? AND receipt IS NULL")
      .bind(receipt.serverTimestamp, receipt.attemptId)
      .run();
  }
  if (event.type === "submit.requested" && receipt.attemptStatus === "submitted") {
    await db
      .prepare(
        `UPDATE readiness_checks SET receipt=CASE WHEN saved_at IS NOT NULL THEN ? END,issue=CASE WHEN saved_at IS NULL THEN 'submission' END,checked_at=?2,last_ready_at=CASE WHEN saved_at IS NOT NULL THEN ?2 ELSE last_ready_at END WHERE practice_id=?3`,
      )
      .bind(receipt.receiptId, receipt.serverTimestamp, receipt.attemptId)
      .run();
  }
}
