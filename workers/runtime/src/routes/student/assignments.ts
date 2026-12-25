import { help } from "../../supervision/help";
import { studentReadiness } from "../../readiness/student";
import { Hono } from "hono";
import type { Env } from "../../env";
import { handleStudentAssignmentsRequest } from "../assignments";

export function createStudentAssignmentRoutes(): Hono<{ Bindings: Env }> {
  const assignments = new Hono<{ Bindings: Env }>();

  assignments.post("/student/attempts/:attemptId/help", help);
  assignments.post("/student/assignments/:assignmentId/readiness", studentReadiness);
  assignments.get("/student/assignments", handleStudentAssignmentsRequest);

  return assignments;
}
