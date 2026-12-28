import {
  NEXT_USE_ACTIONS,
  type AssignmentActorSnapshot,
  type ExamItemStatistics,
  type ExamReview,
  type ExamReviewCommand,
  type ExamReviewCriteria,
  type ExamReviewEvent,
  type ExamReviewItem,
  type ExamReviewReason,
} from "@harbor/attempt-protocol";
import { LaunchRequestError } from "../../../launch/create-preview-attempt";
import { readScoreAmendments } from "../../../results/score-amendments";
import { readRequiredString } from "../../route-request-utils";
import { readAssignmentItemAnalysis } from "./reporting";

function threshold(value: unknown, min: number, max: number): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max)
    throw new LaunchRequestError(
      400,
      `Choose a threshold between ${min} and ${max} or disable it.`,
    );
  return value;
}
function note(value: unknown) {
  const text = readRequiredString(value, "A review note is required.");
  if (text.length > 2000)
    throw new LaunchRequestError(400, "Review notes may contain up to 2,000 characters.");
  return text;
}
export function parseReviewCommand(body: Record<string, unknown>): ExamReviewCommand {
  switch (body.type) {
    case "finish":
      return { type: "finish" };
    case "criteria": {
      const c = body.criteria;
      if (!c || typeof c !== "object" || !("maxCorrectPercent" in c) || !("belowCorrelation" in c))
        throw new LaunchRequestError(400, "Both review criteria are required.");
      return {
        type: "criteria",
        criteria: {
          maxCorrectPercent: threshold(c.maxCorrectPercent, 0, 100),
          belowCorrelation: threshold(c.belowCorrelation, -1, 1),
        },
      };
    }
    case "flag":
      return {
        type: "flag",
        itemId: readRequiredString(body.itemId, "Question required"),
        summary: note(body.summary),
      };
    case "decision": {
      const nextUse = NEXT_USE_ACTIONS.find((a) => a === body.nextUse);
      if (!nextUse) throw new LaunchRequestError(400, "Choose a next-use action.");
      return {
        type: "decision",
        itemId: readRequiredString(body.itemId, "Question required"),
        rationale: note(body.rationale),
        nextUse,
      };
    }
    default:
      throw new LaunchRequestError(400, "Unknown exam review operation.");
  }
}

// Preserve the original basis for flagging even when a correction changes the class distribution.
export function statisticalReasons(original: ExamItemStatistics, criteria: ExamReviewCriteria) {
  const reasons: ExamReviewReason[] = [];
  if (
    criteria.maxCorrectPercent !== null &&
    original.correctFraction !== null &&
    original.fullCredit * 100 <= criteria.maxCorrectPercent * original.scored
  )
    reasons.push("difficulty");
  if (
    criteria.belowCorrelation !== null &&
    original.pointBiserial !== null &&
    original.pointBiserial < criteria.belowCorrelation
  )
    reasons.push("correlation");
  return reasons;
}

async function reviewHistory(db: D1Database, assignmentId: string, versionId: string) {
  const events = await db
    .prepare(`SELECT id, actor_json, created_at, action_json, attempt_count, revision_count, amendment_id
    FROM exam_review_events WHERE assignment_id=? AND assessment_version_id=? ORDER BY id`)
    .bind(assignmentId, versionId)
    .all<{
      id: number;
      actor_json: string;
      created_at: string;
      action_json: string;
      attempt_count: number;
      revision_count: number;
      amendment_id: string | null;
    }>();
  return events.results.map((row): ExamReviewEvent => ({
    id: row.id,
    actor: JSON.parse(row.actor_json),
    createdAt: row.created_at,
    command: JSON.parse(row.action_json),
    attemptCount: row.attempt_count,
    revisionCount: row.revision_count,
    amendmentId: row.amendment_id,
  }));
}

// Private faculty projection. Never join notes into the learner, general analytics or export routes.
export async function readExamReview(db: D1Database, assignmentId: string): Promise<ExamReview> {
  const versionId = await db
    .prepare("SELECT assessment_version_id FROM assignments WHERE id=?")
    .bind(assignmentId)
    .first<string>("assessment_version_id");
  if (!versionId) throw new LaunchRequestError(404, "Assignment not found.");
  const attempts = await db
    .prepare(`SELECT id FROM attempt_results
    WHERE assignment_id=? AND assessment_version_id=? AND status IN ('complete','rescored')
    AND NOT EXISTS (SELECT 1 FROM json_each(test_outcome_variables_json) WHERE json_extract(value,'$.identifier')='HARBOR_SEQUENCE_TARGET')`)
    .bind(assignmentId, versionId)
    .all<{ id: string }>();
  const ids = attempts.results.map((row) => row.id);
  const [analysis, history, { amendments }, revisions] = await Promise.all([
    readAssignmentItemAnalysis(db, ids),
    reviewHistory(db, assignmentId, versionId),
    readScoreAmendments({ db, assignmentId }),
    db
      .prepare(`SELECT item_id, COUNT(*) AS revision_count FROM score_amendment_applications
      WHERE attempt_result_id IN (SELECT value FROM json_each(?)) GROUP BY item_id`)
      .bind(JSON.stringify(ids))
      .all<{ item_id: string; revision_count: number }>(),
  ]);
  const revisionByItem = new Map(revisions.results.map((row) => [row.item_id, row.revision_count]));
  const revisionCount = revisions.results.reduce((n, row) => n + row.revision_count, 0);
  const criteriaEvent = history.findLast((e) => e.command.type === "criteria")?.command;
  const criteria =
    criteriaEvent?.type === "criteria"
      ? criteriaEvent.criteria
      : { maxCorrectPercent: 40, belowCorrelation: 0 };
  const visual = new Set(
    (
      await db
        .prepare(
          "SELECT item_id FROM assessment_item_metadata WHERE assessment_version_id=? AND item_type IN ('qti-hotspot-interaction','qti-select-point-interaction','qti-graphic-gap-match-interaction')",
        )
        .bind(versionId)
        .all<{ item_id: string }>()
    ).results.map((r) => r.item_id),
  );
  const items = analysis.map((row): ExamReviewItem => {
    const events = history.filter((e) => "itemId" in e.command && e.command.itemId === row.itemId);
    const reasons = statisticalReasons(row.original, criteria);
    const revisions = revisionByItem.get(row.itemId) ?? 0;
    const activeCorrection =
      amendments.find(
        (a) =>
          a.assessmentVersionId === versionId && a.itemId === row.itemId && a.status === "active",
      ) ?? null;
    if (events.some((e) => e.command.type === "flag")) reasons.push("manual");
    if (revisions || activeCorrection) reasons.push("adjustment");
    const last = events.at(-1);
    const reviewed =
      last?.command.type === "decision" &&
      last.revisionCount === revisions &&
      last.amendmentId === (activeCorrection?.id ?? null) &&
      last.attemptCount === row.answeredCount + row.skippedCount;
    return {
      ...(visual.has(row.itemId) ? { visual: true } : {}),
      analysis: row,
      history: events,
      reasons,
      revisionCount: revisions,
      activeCorrection,
      state: reviewed ? "reviewed" : reasons.length ? "open" : "unflagged",
    };
  });
  const last = history.at(-1);
  const completed =
    last?.command.type === "finish" &&
    last.revisionCount === revisionCount &&
    last.attemptCount === ids.length &&
    !items.some((item) => item.state === "open")
      ? last
      : null;
  return {
    assignmentId,
    versionId,
    attemptCount: ids.length,
    revisionCount,
    criteria,
    items,
    completed,
    history,
  };
}

export async function recordExamReview(
  db: D1Database,
  assignmentId: string,
  actor: AssignmentActorSnapshot,
  command: ExamReviewCommand,
) {
  const review = await readExamReview(db, assignmentId);
  const item =
    "itemId" in command
      ? review.items.find((i) => i.analysis.itemId === command.itemId)
      : undefined;
  if ("itemId" in command && !item)
    throw new LaunchRequestError(404, "Question not found in this exam.");
  if (command.type === "finish") {
    if (!review.items.length) throw new LaunchRequestError(409, "No scored questions to review.");
    if (review.items.some((i) => i.state === "open"))
      throw new LaunchRequestError(409, "Resolve open questions before finishing.");
    if (review.completed) return review;
  }
  await db
    .prepare(`INSERT INTO exam_review_events
    (assignment_id,assessment_version_id,actor_json,created_at,action_json,attempt_count,revision_count,amendment_id)
    VALUES (?,?,?,?,?,?,?,?)`)
    .bind(
      assignmentId,
      review.versionId,
      JSON.stringify(actor),
      new Date().toISOString(),
      JSON.stringify(command),
      item ? item.analysis.answeredCount + item.analysis.skippedCount : review.attemptCount,
      item?.revisionCount ?? review.revisionCount,
      item?.activeCorrection?.id ?? null,
    )
    .run();
  return readExamReview(db, assignmentId);
}
