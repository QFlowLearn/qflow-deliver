import { requireOwner } from "../../proctor/sessions";
import { readAttemptIdQueryParam } from "../route-params";
import { Hono } from "hono";
import type { Env } from "../../env";
import { createStudentAssignmentRoutes } from "./assignments";
import { createStudentAttemptRoutes } from "./attempts";
import { createStudentDeliveryRoutes } from "./delivery";

export function createStudentRoutes(): Hono<{ Bindings: Env }> {
  const student = new Hono<{ Bindings: Env }>();

  student.use("/content/*", async (c, next) => {
    await requireOwner(c.env, c.req.raw, readAttemptIdQueryParam(new URL(c.req.url)));
    await next();
  });
  student.use("/attempts/:attemptId/*", async (c, next) => {
    await requireOwner(c.env, c.req.raw, c.req.param("attemptId"));
    await next();
  });
  student.route("/", createStudentDeliveryRoutes());
  student.route("/", createStudentAttemptRoutes());
  student.route("/", createStudentAssignmentRoutes());

  return student;
}
