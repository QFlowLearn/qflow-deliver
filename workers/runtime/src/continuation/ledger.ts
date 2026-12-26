import {
  reconcile,
  type DeviceRow,
  type ContinuationPolicy,
  type ContinuationPermit,
  type BootstrapSessionState,
} from "@harbor/attempt-protocol";
import { reject } from "../institution/catalog";
import { schedule } from "../scheduling/store";
import { sha256Hex } from "../publish/digest";
export async function policy(db: D1Database, id: string) {
  return db
    .prepare(
      "SELECT version,minutes,recovery,revision,actor,at FROM continuation_policy WHERE assignment=?",
    )
    .bind(id)
    .first<ContinuationPolicy>();
}
export async function fingerprint(db: D1Database, id: string) {
  const row = await db
    .prepare(
      "SELECT assessment_version_id,policy_snapshot_json,published,(SELECT json_group_array(json_array(learner_id,policy_overrides_json,accommodations_json)) FROM (SELECT * FROM assignment_learner_overrides WHERE assignment_id=assignments.id ORDER BY learner_id)) overrides FROM assignments LEFT JOIN exam_schedules ON assignments.id=assignment_id WHERE assignments.id=?",
    )
    .bind(id)
    .first();
  return sha256Hex(new TextEncoder().encode(JSON.stringify(row)));
}
export async function permit(
  db: D1Database,
  attempt: string,
  session: BootstrapSessionState,
  device: string,
) {
  const row = await db
    .prepare(
      `SELECT p.* FROM attempt_entries a JOIN continuation_policy p ON p.assignment=a.assignment_id AND p.version=a.assessment_version_id JOIN assignments x ON x.id=p.assignment WHERE a.id=? AND a.actor_kind='student-learner' AND x.status='active' AND p.minutes>0`,
    )
    .bind(attempt)
    .first<ContinuationPolicy & { assignment: string }>();
  if (
    !row ||
    !device ||
    session.transferredAt ||
    session.submissionReceiptId ||
    row.revision !== (await fingerprint(db, row.assignment))
  )
    return;
  const { live } = await schedule(db, row.assignment);
  if (live?.plan.rooms.some((r) => r.mode !== "on-site")) return;
  const deadline = session.timing?.softCloseAt ?? session.timing?.expiresAt;
  if (!deadline || !(Date.parse(deadline) > Date.now())) return;
  const { assignment: _, ...settings } = row;
  return {
    ...settings,
    device,
    issued: new Date().toISOString(),
    expires: deadline,
  } satisfies ContinuationPermit;
}
export async function ledger(db: D1Database, id: string) {
  const { live } = await schedule(db, id);
  // Preserve attempts and published seats after roster changes. Never infer submission from attendance.
  const rows = (
    await db
      .prepare(`WITH enrolled AS (
 SELECT learner_id learner FROM assignment_learner_targets WHERE assignment_id=?1
 UNION SELECT learner_id FROM assignment_section_targets t JOIN section_memberships m ON t.section_id=m.section_id WHERE t.assignment_id=?1 AND m.status='active' AND m.role IN ('learner','student')
 UNION SELECT j.key FROM exam_schedules s,json_each(s.published,'$.seats') j WHERE assignment_id=?1
 UNION SELECT actor_id FROM attempt_entries WHERE assignment_id=?1 AND actor_kind='student-learner'
 )
 SELECT l.id learner,l.display_name name,a.id attempt,d.device,d.prepared,d.revision,d.expires,json_extract(d.inventory,'$.rehearsal') rehearsal,
 coalesce(s.seen_at,d.prepared,a.created_at) seen,coalesce(f.source_receipt_id,e.receipt_id) receipt,
 coalesce(f.submitted_at,e.server_timestamp) confirmed,r.id result,m.mark,h.action exception,h.reason note,
 coalesce(f.source_event_type,e.event_type,'')='timing.auto-submit.requested' automatic
 FROM enrolled n JOIN harbor_learners l ON l.id=n.learner
 LEFT JOIN attempt_entries a ON a.id=(SELECT id FROM attempt_entries WHERE assignment_id=?1 AND actor_kind='student-learner' AND actor_id=l.id ORDER BY created_at DESC LIMIT 1)
 LEFT JOIN continuation_devices d ON d.attempt=a.id
 LEFT JOIN exam_signals s ON s.attempt_id=a.id
 LEFT JOIN exam_attendance m ON m.assignment_id=?1 AND m.learner_id=l.id
 LEFT JOIN result_finalizations f ON f.id=(SELECT id FROM result_finalizations WHERE attempt_id=a.id ORDER BY submitted_at DESC LIMIT 1)
 LEFT JOIN attempt_results r ON r.attempt_id=a.id AND r.status='complete' AND r.source_receipt_id=f.source_receipt_id
 LEFT JOIN attempt_evidence_events e ON e.id=(SELECT id FROM attempt_evidence_events WHERE attempt_id=a.id AND event_type IN ('submit.requested','timing.auto-submit.requested') AND outcome='accepted' AND receipt_id IS NOT NULL ORDER BY server_timestamp DESC LIMIT 1)
 LEFT JOIN continuation_review h ON h.id=(SELECT id FROM continuation_review WHERE assignment=?1 AND learner=l.id ORDER BY id DESC LIMIT 1)
 ORDER BY name,l.id`)
      .bind(id)
      .all<DeviceRow>()
  ).results;
  return rows.map((row) => ({
    ...row,
    room: live?.seats[row.learner]?.name ?? "Assignment",
    duration: live?.seats[row.learner]?.seconds ?? null,
  }));
}
export async function pendingDecision(db: D1Database, id: string) {
  const pending = reconcile(await ledger(db, id)).outstanding;
  return pending.length
    ? sha256Hex(
        new TextEncoder().encode(
          JSON.stringify(
            pending.map((r) => [r.learner, r.attempt, r.receipt, r.exception, r.prepared]),
          ),
        ),
      )
    : null;
}
export async function guardClose(db: D1Database, id: string) {
  if (!(await policy(db, id))) return;
  const hash = await pendingDecision(db, id);
  if (
    hash &&
    !(await db
      .prepare(
        "SELECT 1 FROM continuation_review WHERE assignment=? AND action=? AND id=(SELECT max(id) FROM continuation_review WHERE assignment=?)",
      )
      .bind(id, "Close with exceptions " + hash, id)
      .first())
  )
    reject("Reconcile outstanding devices or record a closure decision in Offline delivery.", 409);
}
