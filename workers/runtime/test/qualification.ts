import { expect } from "vitest";
import { audit, type Case, type Fact } from "../../../tools/load/ledger";

export async function records(db: D1Database) {
  const rows = await db
    .prepare(`SELECT s.tenant_id tenant,a.assignment_id assignment,a.actor_id learner,a.id attempt,
 e.event_type event,e.sequence_number sequence,e.item_id item,e.receipt_id receipt,
 json_extract(e.payload_json,'$.responseState.itemState.responseVariables[0].value') value
 FROM attempt_evidence_events e JOIN attempt_entries a ON a.id=e.attempt_id
 JOIN assessment_versions v ON v.id=a.assessment_version_id JOIN assessments s ON s.id=v.assessment_id
 WHERE e.outcome='accepted' AND e.event_type IN ('response.changed','submit.requested')`)
    .all<{
      tenant: string;
      assignment: string;
      learner: string;
      attempt: string;
      event: string;
      sequence: number;
      item: string;
      receipt: string;
      value: string;
    }>();
  const facts: Fact[] = rows.results.map(({ event, sequence, item, value, ...key }) =>
    event === "response.changed"
      ? { ...key, kind: "save", sequence, item, value }
      : { ...key, kind: "submission" },
  );
  const results = await db
    .prepare(`SELECT s.tenant_id tenant,r.assignment_id assignment,a.actor_id learner,r.attempt_id attempt,
 r.source_receipt_id receipt,r.total_score score,r.status,i.response_variables_json answer
 FROM attempt_results r JOIN attempt_entries a ON a.id=r.attempt_id
 JOIN assessment_versions v ON v.id=r.assessment_version_id JOIN assessments s ON s.id=v.assessment_id
 LEFT JOIN attempt_result_items i ON i.attempt_result_id=r.id`)
    .all<{
      tenant: string;
      assignment: string;
      learner: string;
      attempt: string;
      receipt: string;
      score: number;
      status: string;
      answer: string;
    }>();
  for (const { status, answer, ...row } of results.results) {
    expect(status).toBe("complete");
    const last = rows.results
      .filter((e) => e.attempt === row.attempt && e.event === "response.changed")
      .sort((a, b) => b.sequence - a.sequence)[0];
    expect(JSON.parse(answer)).toContainEqual({ identifier: "RESPONSE", value: last.value });
    facts.push({ ...row, kind: "result", manual: false });
  }
  return facts;
}

export async function reconcileDrill(db: D1Database, plan: Case[], sink: Fact[]) {
  const facts = await records(db);
  const queue = await db
    .prepare("SELECT attempt_id,source_receipt_id,submitted_at,status FROM result_finalizations")
    .all<{ attempt_id: string; source_receipt_id: string; submitted_at: string; status: string }>();
  expect(queue.results.length).toBe(facts.filter((f) => f.kind === "submission").length);
  for (const job of queue.results) {
    const submission = facts.find(
      (f) =>
        f.kind === "submission" &&
        f.attempt === job.attempt_id &&
        f.receipt === job.source_receipt_id,
    );
    expect(submission).toBeDefined();
    if (job.status === "pending") facts.push({ ...submission!, kind: "pending" });
    else expect(job.status).toBe("complete");
  }
  const check = audit(plan, [...facts, ...sink]);
  expect(check.errors).toEqual([]);
  return {
    ...check.counts,
    oldestMs: Math.max(
      0,
      ...queue.results
        .filter((j) => j.status === "pending")
        .map((j) => Date.now() - Date.parse(j.submitted_at)),
    ),
  };
}

// Copy a quiescent synthetic fixture only. No auth sessions, notification workers or sender bindings.
export const gradeSchema = "CREATE TABLE drill_grade_sink (entry TEXT NOT NULL)";
export async function gradebook(db: D1Database) {
  const { results } = await db
    .prepare("SELECT entry FROM drill_grade_sink")
    .all<{ entry: string }>();
  return results.map((row) => JSON.parse(row.entry) as Fact);
}
const tables = [
  "assessments",
  "assessment_versions",
  "delivery_artifacts",
  "assignments",
  "harbor_learners",
  "assignment_learner_targets",
  "assignment_learner_overrides",
  "attempt_entries",
  "attempt_accommodation_snapshots",
  "attempt_evidence_events",
  "result_finalizations",
  "attempt_results",
  "attempt_result_items",
  "score_amendments",
  "result_score_revisions",
  "exam_review_events",
  "performance_reports",
  "result_exports",
  "drill_grade_sink",
];
export async function restoreFixture(
  source: D1Database,
  bucket: R2Bucket,
  target: D1Database,
  content: R2Bucket,
) {
  expect(target).not.toBe(source);
  expect(content).not.toBe(bucket);
  await target.exec(gradeSchema);
  let bytes = 0;
  for (const table of tables) {
    const rows = (
      await source
        .prepare("SELECT * FROM " + table)
        .all<Record<string, string | number | null | number[]>>()
    ).results;
    if (!rows.length) continue;
    const keys = Object.keys(rows[0]);
    const insert = target.prepare(
      "INSERT INTO " +
        table +
        " (" +
        keys.map((k) => '"' + k + '"').join() +
        ") VALUES (" +
        keys.map(() => "?").join() +
        ")",
    );
    await target.batch(rows.map((row) => insert.bind(...keys.map((k) => row[k]))));
  }
  expect((await target.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
  const keys = await target
    .prepare(
      `SELECT package_object_key k FROM assessment_versions UNION SELECT manifest_object_key FROM assessment_versions UNION SELECT object_key FROM delivery_artifacts`,
    )
    .all<{ k: string }>();
  for (const { k } of keys.results) {
    const original = await bucket.get(k);
    const data = await original!.arrayBuffer();
    bytes += data.byteLength;
    await content.put(k, data);
    const restored = await content.get(k);
    expect(restored!.etag).toBe(original!.etag);
  }
  return { objects: keys.results.length, bytes };
}
