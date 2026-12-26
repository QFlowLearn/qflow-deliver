import { outcomeSummary } from "../../../results/follow-up-report";
import { decisionImpact, type DecisionChange } from "@harbor/attempt-protocol";
import { readStandard } from "../../../results/standard";
import type {
  AssignmentActorSnapshot,
  PerformanceReport,
  PerformanceWorkspace,
  ScoreAmendmentAction,
} from "@harbor/attempt-protocol";
import { LaunchRequestError } from "../../../launch/create-preview-attempt";
import { readExamReview } from "./exam-review";
import { readAssignmentItemAnalysis } from "./reporting";
import { buildPerformancePdf } from "../../../reports/instructor-report-exports";

const corrections: Record<ScoreAmendmentAction, string> = {
  "accept-additional-response": "Accepted an additional answer.",
  "set-correct-response": "Replaced the key.",
  "exclude-from-score": "Excluded from scoring.",
  "award-full-credit": "Awarded full credit.",
};
const next = {
  retain: "Retain for reuse.",
  reteach: "Revisit in class.",
  revise: "Revise before reuse.",
  retire: "Retire the item.",
};
interface Result {
  id: string;
  original: number | null;
  original_max: number | null;
  total_score: number | null;
  max_score: number | null;
}
function measures(rows: Result[]) {
  let increased = 0,
    decreased = 0,
    unchanged = 0,
    missing = 0,
    original = 0,
    final = 0;
  const gains = new Set<number | null>();
  const before = new Set<number>(),
    after = new Set<number>();
  for (const row of rows) {
    const { original: a, original_max: b, total_score: x, max_score: y } = row;
    if (b !== null && b > 0) before.add(b);
    if (y !== null && y > 0) after.add(y);
    if (a === null || x === null || !b || !y || b < 0 || y < 0) {
      missing++;
      continue;
    }
    original += a / b;
    final += x / y;
    if (x * b > a * y) {
      increased++;
      gains.add(b === y ? x - a : null);
    } else if (x * b < a * y) decreased++;
    else unchanged++;
  }
  const n = rows.length - missing;
  const column = (sum: number, max: Set<number>) => ({
    mean: n ? (sum * 100) / n : null,
    points: max.size === 1 ? [...max][0] : null,
  });
  return {
    submissions: rows.length,
    missing,
    increased,
    uniformGain: gains.size === 1 ? [...gains][0] : null,
    decreased,
    unchanged,
    original: column(original, before),
    final: column(final, after),
  };
}

function text(value: unknown, limit: number) {
  if (value === undefined) return "";
  if (typeof value !== "string" || value.length > limit)
    throw new LaunchRequestError(400, "Invalid report text.");
  return value.replace(/\s+/g, " ").trim();
}

export async function committeeMinimum(db: D1Database, id: string) {
  return (
    (await db
      .prepare(
        "SELECT p.minimum_learners FROM assignments a JOIN assessments s ON s.id=a.assessment_id JOIN competency_reporting_policy p ON p.tenant_id=s.tenant_id WHERE a.id=?",
      )
      .bind(id)
      .first<number>("minimum_learners")) ?? 5
  );
}
export async function performanceWorkspace(
  db: D1Database,
  id: string,
  actor: AssignmentActorSnapshot,
  approval?: Record<string, unknown>,
): Promise<PerformanceWorkspace> {
  const review = await readExamReview(db, id);
  const event = review.completed;
  if (approval && !event)
    throw new LaunchRequestError(409, "Resolve outstanding decisions and finish review first.");
  const assignment = await db
    .prepare(
      "SELECT title,(SELECT COUNT(*) FROM attempt_results WHERE assignment_id=?) AS results FROM assignments WHERE id=?",
    )
    .bind(id, id)
    .first<{ title: string; results: number }>();
  // Rank before checking totals. Missing grades must not substitute an earlier attempt.
  const { results } = await db
    .prepare(`WITH ranked AS (
    SELECT r.id,r.total_score,r.max_score,
    CASE WHEN v.id IS NULL THEN r.total_score ELSE v.previous_total_score END AS original,
    CASE WHEN v.id IS NULL THEN r.max_score ELSE v.previous_max_score END AS original_max,
    ROW_NUMBER() OVER(PARTITION BY e.actor_kind,e.actor_id ORDER BY r.submitted_at DESC,r.finalized_at DESC,r.id DESC) AS position
    FROM attempt_results r JOIN attempt_entries e ON e.id=r.attempt_id
    LEFT JOIN result_score_revisions v ON v.attempt_result_id=r.id AND v.revision_number=1
    WHERE r.assignment_id=? AND r.assessment_version_id=? AND r.status IN ('complete','rescored')
    AND e.actor_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM json_each(r.test_outcome_variables_json) WHERE json_extract(value,'$.identifier')='HARBOR_SEQUENCE_TARGET')
  ) SELECT * FROM ranked WHERE position=1`)
    .bind(id, review.versionId)
    .all<Result>();
  const analysis =
    results.length === review.attemptCount
      ? review.items.map((i) => i.analysis)
      : await readAssignmentItemAnalysis(
          db,
          results.map((r) => r.id),
        );
  const byId = new Map(analysis.map((a) => [a.itemId, a]));
  const history = await db
    .prepare(
      "SELECT snapshot,review_event_id FROM performance_reports WHERE assignment_id=? ORDER BY edition DESC",
    )
    .bind(id)
    .all<{ snapshot: string; review_event_id: number }>();
  const minimum = await committeeMinimum(db, id);
  const editions = history.results.map((row, i) => ({
    report: JSON.parse(row.snapshot) as PerformanceReport,
    superseded: i > 0 || row.review_event_id !== event?.id,
  }));
  for (const { report } of editions)
    if (
      report.passing &&
      (report.submissions < minimum || (report.followUpMinimum ?? minimum) < minimum)
    )
      report.passing = "Passing outcomes suppressed for this cohort.";
  const summaries = approval?.summaries;
  if (summaries !== undefined && !Array.isArray(summaries))
    throw new LaunchRequestError(400, "Invalid decision summaries.");
  const reviewed = review.items
    .map((item, index) => ({ item, number: String(index + 1).padStart(2, "0") }))
    .filter(({ item }) => item.state !== "unflagged");
  const policy = await readStandard(db, review.versionId, id);
  for (const e of editions)
    if (policy && e.report.standardEdition !== policy.edition) e.superseded = true;
  const changes = new Map<string, DecisionChange>();
  if (policy) {
    const records = await db
      .prepare(
        "SELECT d.* FROM standard_decisions d JOIN attempt_results r ON r.id=d.result_id WHERE r.assignment_id=? AND r.assessment_version_id=? ORDER BY d.rowid",
      )
      .bind(id, review.versionId)
      .all<{ result_id: string; snapshot: string }>();
    const population = new Set(results.map((r) => r.id));
    for (const row of records.results) {
      if (!population.has(row.result_id)) continue;
      const after = JSON.parse(row.snapshot);
      changes.set(row.result_id, { before: changes.get(row.result_id)?.before ?? after, after });
    }
    if (changes.size !== results.length)
      throw new LaunchRequestError(
        409,
        "Missing decision records. Recheck scoring before approval.",
      );
  }
  const ungraded = policy
    ? await db
        .prepare(
          "WITH ranked AS (SELECT r.status,ROW_NUMBER() OVER(PARTITION BY e.actor_kind,e.actor_id ORDER BY r.submitted_at DESC,r.finalized_at DESC,r.id DESC) AS position FROM attempt_results r JOIN attempt_entries e ON e.id=r.attempt_id WHERE r.assignment_id=? AND r.assessment_version_id=? AND r.status IN ('pending','complete','rescored') AND e.actor_id IS NOT NULL) SELECT COUNT(*) AS ungraded FROM ranked WHERE position=1 AND status='pending'",
        )
        .bind(id, review.versionId)
        .first<number>("ungraded")
    : 0;
  const release = !!policy && approval?.release === true;
  if (release && (ungraded || [...changes.values()].some((c) => c.after.state === "Pending")))
    throw new LaunchRequestError(409, "Resolve pending decisions before release.");
  const followUp = policy
    ? await outcomeSummary(
        db,
        id,
        results.map((r) => r.id),
        minimum,
      )
    : "";
  const draft: PerformanceReport = {
    ...(followUp ? { followUpMinimum: minimum } : {}),
    ...(policy
      ? {
          standardEdition: policy.edition,
          passing:
            results.length < minimum
              ? "Passing outcomes suppressed for this cohort."
              : decisionImpact([...changes.values()]) +
                (ungraded ? " Awaiting grading on " + ungraded + " latest submissions." : "") +
                (followUp ? " " + followUp : ""),
          released: release,
        }
      : {}),
    id: approval ? "APR-" + crypto.randomUUID().slice(0, 8).toUpperCase() : "Draft",
    edition: editions.length + 1,
    title: assignment!.title,
    version: review.versionId,
    revisions: review.revisionCount,
    reviewedAt: event?.createdAt ?? null,
    role: actor.role,
    approvedAt: approval ? new Date().toISOString() : null,
    distribution: "Faculty and curriculum committee",
    criteria: review.criteria,
    ...measures(results),
    retakes: review.attemptCount - results.length,
    omitted: assignment!.results - review.attemptCount,
    summary: text(approval?.summary, 800),
    decisions: reviewed.map(({ item, number }, index) => {
      const a = byId.get(item.analysis.itemId);
      const decision = item.history.at(-1)?.command;
      const unresolved = item.state === "open";
      return {
        number,
        original: a?.original ?? null,
        final: a?.current ?? null,
        unresolved,
        scoring: item.activeCorrection
          ? corrections[item.activeCorrection.action]
          : item.revisionCount
            ? "Restored original scoring."
            : "Kept original scoring.",
        followUp: unresolved
          ? "Decision pending."
          : decision?.type === "decision"
            ? next[decision.nextUse]
            : "",
        summary: text(summaries?.[index], 600),
      };
    }),
  };
  if (approval && event) {
    if (!results.length) throw new LaunchRequestError(409, "No submissions to report.");
    const pdf = await buildPerformancePdf(draft).catch((err: unknown) => {
      if (!(err instanceof LaunchRequestError) || err.status !== 400) throw err;
      draft.pdfLimitation =
        "PDF unavailable. The embedded fonts cannot reproduce all text. Download HTML for the complete edition.";
      // Older schemas require a non-null BLOB. Never serve this marker as a PDF.
      return new Uint8Array(0);
    });
    await db.batch([
      db
        .prepare(
          "INSERT INTO performance_reports(id,assignment_id,edition,review_event_id,approved_by,snapshot,pdf) VALUES(?,?,?,?,?,?,?)",
        )
        .bind(draft.id, id, draft.edition, event.id, actor.actorId, JSON.stringify(draft), pdf),
      ...(release
        ? [...changes].map(([result, change]) =>
            db
              .prepare(
                "INSERT INTO standard_releases(report_id,result_id,snapshot,released_at) VALUES(?,?,?,?)",
              )
              .bind(draft.id, result, JSON.stringify(change.after), draft.approvedAt),
          )
        : []),
    ]);
    return {
      editions: [
        { report: draft, superseded: false },
        ...editions.map((e) => ({ ...e, superseded: true })),
      ],
      draft: {
        ...draft,
        id: "Draft",
        edition: draft.edition + 1,
        ...(policy ? { released: false } : {}),
        approvedAt: null,
        summary: "",
        decisions: draft.decisions.map((d) => ({ ...d, summary: "" })),
      },
    };
  }
  return { draft, editions };
}
