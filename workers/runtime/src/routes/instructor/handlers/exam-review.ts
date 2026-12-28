import { reviewFigure } from "./figure";
import { shareReview } from "../../qflow/review-evidence";
import { withAssignment, type InstructorContext } from "../context";
import { readJsonObject } from "../../route-request-utils";
import { parseReviewCommand, readExamReview, recordExamReview } from "../services/exam-review";

export function handleExamReview(c: InstructorContext) {
  c.header("Cache-Control", "private, no-store");
  return withAssignment(c, async (scope, assignmentId) => {
    const figure = c.req.query("figure");
    if (figure && c.req.method === "GET") return reviewFigure(c, assignmentId, figure);
    const command = c.req.method === "GET" ? null : await readJsonObject(c.req.raw);
    const review =
      command && command.type !== "share-author"
        ? await recordExamReview(
            scope.db,
            assignmentId,
            c.get("staffActor"),
            parseReviewCommand(command),
          )
        : await readExamReview(scope.db, assignmentId);
    const publication = await scope.db
      .prepare(
        "SELECT 1 FROM qflow_publish_requests WHERE assessment_version_id=? AND status='published'",
      )
      .bind(review.versionId)
      .first();
    if (!publication) return c.json(review);
    if (command?.type === "share-author")
      await shareReview(
        scope.db,
        assignmentId,
        review.versionId,
        c.get("staffActor").actorId,
        command.reader,
        command.grant,
      );
    const access = await scope.db
      .prepare(
        "SELECT author_id FROM author_review_access WHERE assignment_id=? AND version_id=? ORDER BY granted_at",
      )
      .bind(assignmentId, review.versionId)
      .all<{ author_id: string }>();
    return c.json({ ...review, authorReaders: access.results.map((row) => row.author_id) });
  });
}
