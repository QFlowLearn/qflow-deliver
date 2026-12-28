import { releasedGrades, returnScore } from "../results/team-policy";
import type { CampusGrade, Connection, CampusStage } from "@harbor/attempt-protocol";
import { publishLtiOutcomeForAttemptResult } from "../lti/outcomes";
import type { Env } from "../env";
import { reject } from "./catalog";

type GradeRow = Omit<CampusGrade, "eligible" | "stage" | "reason"> & {
  decision: string | null;
  resultStatus: string | null;
  delivery: string | null;
  priorColumn: string | null;
  correctLink: number;
  submitted: string | null;
  closed: number;
};
export function gradeStage(row: GradeRow, column: string | null): [CampusStage, string] {
  if (row.decision === "Excused" && !row.attempt) return ["Excused", "No grade due"];
  if (row.decision === "Held") return ["Held", "Staff review"];
  if (!row.enrolled) return ["Held", "Enrollment ended · retain work"];
  if (!row.assigned) return ["Held", "Review assignment targets"];
  if (!row.attempt) return row.closed ? ["Absent", "No attempt"] : ["Expected", ""];
  if (!row.result && !row.submitted) return ["In progress", ""];
  if (
    !["complete", "rescored"].includes(row.resultStatus ?? "") ||
    row.score === null ||
    row.maximum === null ||
    row.maximum <= 0
  )
    return ["Awaiting grading", "Confirm a final score"];
  if (!row.correctLink || !row.column)
    return ["Held", "Open the linked exam with grade return enabled"];
  if (column !== row.column || (row.priorColumn && row.priorColumn !== row.column))
    return ["Held", "Review conflicting grade columns"];
  if (row.accepted && row.score === row.previous && row.maximum === row.previousMax)
    return ["Returned", ""];
  if (row.delivery === "failed")
    return ["Rejected", "Check grade service and permissions before retrying"];
  if (row.delivery === "skipped") return ["Held", "Review score format and grade service"];
  return row.accepted ? ["Correction", "Replace the accepted score"] : ["Ready", ""];
}
export async function grades(
  db: D1Database,
  tenant: string,
  c: Connection,
): Promise<CampusGrade[]> {
  const { results } = await db
    .prepare(`WITH assigned AS (
 SELECT learner_id FROM assignment_learner_targets WHERE assignment_id=?1
 UNION SELECT m.learner_id FROM assignment_section_targets t JOIN section_memberships m ON m.section_id=t.section_id WHERE t.assignment_id=?1 AND m.status='active' AND m.role IN ('learner','student')
 ), expected AS (
 SELECT learner_id FROM assigned UNION SELECT learner_id FROM section_memberships WHERE section_id=?2
 UNION SELECT actor_id FROM attempt_entries WHERE assignment_id=?1 AND actor_kind='student-learner')
 SELECT l.id learner,l.display_name name,m.status IS 'active' enrolled,x.learner_id IS NOT NULL assigned,
 a.id attempt,r.id result,r.result_finalization_id finalization,r.status resultStatus,r.total_score score,r.max_score maximum,
 f.submitted_at submitted,d.status delivery,link.ags_lineitem_url AS "column",
 link.registration_id=?4 AND link.context_id=?5 AND link.learner_id=l.id AND a.assessment_version_id=?6 correctLink,
 h.destination priorColumn,h.accepted,h.score previous,h.maximum previousMax,p.decision,
 coalesce(json_extract(o.policy_overrides_json,'$.additionalTimeSeconds'),0) extra,
 (SELECT status='closed' FROM assignments WHERE id=?1) closed
 FROM expected e JOIN harbor_learners l ON l.id=e.learner_id AND l.tenant_id=?3
 LEFT JOIN assigned x ON x.learner_id=l.id
 LEFT JOIN section_memberships m ON m.section_id=?2 AND m.learner_id=l.id
 LEFT JOIN assignment_learner_overrides o ON o.assignment_id=?1 AND o.learner_id=l.id
 LEFT JOIN campus_dispositions p ON p.exam=?1 AND p.learner=l.id
 LEFT JOIN attempt_entries a ON a.id=(SELECT id FROM attempt_entries WHERE assignment_id=?1 AND actor_id=l.id AND actor_kind='student-learner' ORDER BY created_at DESC,id LIMIT 1)
 LEFT JOIN result_finalizations f ON f.attempt_id=a.id
 LEFT JOIN attempt_results r ON r.attempt_id=a.id
 LEFT JOIN lti_attempt_launches link ON link.attempt_id=a.id
 LEFT JOIN lti_outcome_deliveries d ON d.result_finalization_id=r.result_finalization_id
 LEFT JOIN campus_returns h ON h.attempt=a.id
 ORDER BY l.display_name,l.id`)
    .bind(c.exam, c.section, tenant, c.registration, c.context, c.version)
    .all<GradeRow>();
  const grades = await releasedGrades(db, c.exam, c.version);
  if (grades) for (const r of results) Object.assign(r, returnScore(grades.get(r.learner)));
  const columns = new Set(results.flatMap((r) => (r.correctLink && r.column ? [r.column] : [])));
  const column = columns.size === 1 ? [...columns][0] : null;
  return results.map((r) => {
    const [stage, reason] = gradeStage(r, column ?? null);
    return {
      learner: r.learner,
      name: r.name,
      attempt: r.attempt,
      result: r.result,
      finalization: r.finalization,
      score: r.score,
      maximum: r.maximum,
      extra: r.extra,
      assigned: r.assigned,
      enrolled: r.enrolled,
      accepted: r.accepted,
      previous: r.previous,
      previousMax: r.previousMax,
      column: r.column
        ? "Column " + (r.column.split(/[?#]/)[0]?.split("/").filter(Boolean).pop() ?? "unknown")
        : null,
      stage,
      reason,
      eligible: ["Ready", "Correction", "Rejected"].includes(stage),
    };
  });
}
export async function returnGrades(env: Env, selection: CampusGrade[]) {
  for (const row of selection) {
    if (!row.eligible || !row.attempt || !row.result || !row.finalization)
      reject("Only selected final scores can be sent.");
    await publishLtiOutcomeForAttemptResult({
      db: env.HARBOR_DB,
      env,
      attemptId: row.attempt,
      attemptResultId: row.result,
      resultFinalizationId: row.finalization,
      scoredAt: new Date().toISOString(),
      approvedReturn: true,
    });
  }
}
