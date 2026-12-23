import { withAssignment, type InstructorContext } from "../context";
import { readJsonObject } from "../../route-request-utils";
import { parseReviewCommand, readExamReview, recordExamReview } from "../services/exam-review";

export function handleExamReview(c: InstructorContext) {
  c.header("Cache-Control", "private, no-store");
  return withAssignment(c, async (scope, assignmentId) => {
    const review =
      c.req.method === "GET"
        ? await readExamReview(scope.db, assignmentId)
        : await recordExamReview(
            scope.db,
            assignmentId,
            c.get("staffActor"),
            parseReviewCommand(await readJsonObject(c.req.raw)),
          );
    return c.json(review);
  });
}
