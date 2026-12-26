import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { parseStaffRole, type StaffGrant } from "./permissions";
import { staffAccessEvents, staffGrants } from "./schema";

/** Read fresh grants on every protected request so revocation applies immediately. */
export async function readActiveStaffGrants(
  db: D1Database,
  tenantId: string,
  learnerId: string,
  now: number,
): Promise<readonly StaffGrant[]> {
  const rows = await drizzle(db)
    .select()
    .from(staffGrants)
    .where(and(eq(staffGrants.tenantId, tenantId), eq(staffGrants.learnerId, learnerId)))
    .all();
  const grants: StaffGrant[] = [];
  for (const row of rows) {
    const role = parseStaffRole(row.role);
    if (
      !role ||
      row.revokedAt ||
      (row.expiresAt !== null &&
        (!Number.isFinite(Date.parse(row.expiresAt)) || Date.parse(row.expiresAt) <= now))
    )
      continue;
    if ((role === "invigilator" || role === "scorer") !== (row.assignmentId !== null)) continue;
    grants.push({ id: row.id, role, assignmentId: row.assignmentId });
  }
  const delegated = await db
    .prepare(`SELECT g.id,g.role,g.assignment,NULL program FROM institution_exam_roles g
 LEFT JOIN exam_schedules s ON s.assignment_id=g.assignment
 WHERE g.tenant=?1 AND g.actor=?2 AND (g.role!='invigilator' OR EXISTS
 (SELECT 1 FROM json_each(s.published,'$.plan.rooms') r,json_each(r.value,'$.supervisors') supervisor WHERE supervisor.value=?2))
 UNION ALL SELECT id,role,cohort,cohort FROM institution_program_roles WHERE tenant=?1 AND actor=?2 AND role='approver'`)
    .bind(tenantId, learnerId)
    .all<{ id: string; role: string; assignment: string; program: string | null }>();
  for (const g of delegated.results) {
    if (g.role === "scorer" || g.role === "invigilator")
      grants.push({ id: g.id, assignmentId: g.assignment, role: g.role });
    if (g.role === "scheduler" || g.role === "coordinator" || g.role === "approver")
      grants.push({
        id: g.id,
        assignmentId: g.assignment,
        role: "assessment-manager",
        delegation: g.role,
        program: g.program ?? undefined,
      });
  }
  return grants;
}

/** Append safe request outcomes; failures are not silently discarded. */
export async function recordStaffAccess(
  db: D1Database,
  event: Omit<typeof staffAccessEvents.$inferInsert, "id" | "createdAt">,
): Promise<void> {
  await drizzle(db)
    .insert(staffAccessEvents)
    .values({ ...event, id: crypto.randomUUID(), createdAt: new Date().toISOString() })
    .run();
}
