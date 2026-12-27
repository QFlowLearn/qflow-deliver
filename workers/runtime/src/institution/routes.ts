import { canCoordinate } from "./day-view";
import { programs } from "../accreditation/sources";
import { readStaffPrincipal } from "../staff/authorization";
import type { AppContext } from "../routes/hono-utils";
import { readJsonObject } from "../routes/route-request-utils";
import { catalog, reject } from "./catalog";
import { plan } from "./changes";
import { timing } from "./policy";
export async function institution(c: AppContext) {
  c.header("Cache-Control", "private, no-store");
  const staff = await readStaffPrincipal(c.req.raw, c.env);
  const db = c.env.HARBOR_DB;
  if (c.req.method === "GET" && c.req.query("access") === "1") {
    const admin = staff.grants.some(
      (g) => g.role === "tenant-administrator" && g.assignmentId === null,
    );
    const managed =
      admin ||
      !!(await db
        .prepare(
          "SELECT 1 FROM current_institution_grants WHERE actor=? AND tenant=? AND role='manager' LIMIT 1",
        )
        .bind(staff.learnerId, staff.tenantId)
        .first());
    return c.json({
      coordinate: canCoordinate(staff),
      manage: managed,
      accreditation: (await programs(db, staff)).length > 0,
      annual: admin || staff.grants.some((g) => g.delegation === "approver"),
    });
  }
  const data = await catalog(db, staff);
  if (c.req.method === "GET") return c.json(data);
  const { token, command } = await readJsonObject(c.req.raw);
  if (!command || typeof command !== "object" || Array.isArray(command))
    return reject("Select an action.");
  const input = command as Record<string, unknown>;
  if (input.operation === "timing") {
    const exam = data.exams.find((e) => e.id === input.assignment);
    if (!exam || !data.admin) return reject("Assignment unavailable.", 403);
    return c.json(await timing(db, staff.tenantId, exam.id));
  }
  const { report, writes, history } = await plan(db, staff, data, input);
  if (token === undefined) return c.json(report);
  if (token !== report.token || report.errors.length)
    return reject("Preview and resolve the changes first.", 409);
  await db.batch([...writes, history]);
  return c.json(await catalog(db, staff));
}
