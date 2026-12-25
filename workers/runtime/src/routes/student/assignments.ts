import { advising } from "../../advising/routes";
import { entry } from "../../proctor/frame";
import { checkIn, review } from "../../proctor/sessions";
import { help } from "../../supervision/help";
import { studentReadiness } from "../../readiness/student";
import { Hono } from "hono";
import type { Env } from "../../env";
import { handleStudentAssignmentsRequest } from "../assignments";

export function createStudentAssignmentRoutes(): Hono<{ Bindings: Env }> {
  const assignments = new Hono<{ Bindings: Env }>();

  assignments.post("/advising", advising);
  assignments.post("/student/attempts/:attemptId/help", help);
  assignments.post("/student/assignments/:assignmentId/readiness", studentReadiness);
  assignments.post("/student/assignments/:assignmentId/check-in", checkIn);
  assignments.post("/proctor/entry", entry);
  assignments.post("/proctor/review", review);
  assignments.get("/student/assignments", handleStudentAssignmentsRequest);

  return assignments;
}
