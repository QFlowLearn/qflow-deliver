import type { InstitutionWorkspace } from "@harbor/attempt-protocol";
import { LaunchRequestError } from "../launch/create-preview-attempt";
import type { StaffPrincipal } from "../staff/authorization";

export function reject(message: string, status = 400): never {
  throw new LaunchRequestError(status, message);
}
export function liveGrant(g: { expires: string | null; revoked: string | null }) {
  return !g.revoked && (!g.expires || Date.parse(g.expires) > Date.now());
}
export async function catalog(
  db: D1Database,
  principal: StaffPrincipal,
): Promise<InstitutionWorkspace> {
  const tenant = principal.tenantId;
  const admin = principal.grants.some((g) => g.role === "tenant-administrator" && !g.assignmentId);
  const actor = principal.learnerId;
  const managed = admin
    ? []
    : (
        await db
          .prepare(
            "SELECT scope FROM current_institution_grants WHERE tenant=? AND actor=? AND role='manager'",
          )
          .bind(tenant, actor)
          .all<{ scope: string }>()
      ).results.map((r) => r.scope);
  if (!admin && !managed.length)
    reject("Institution administration requires an access grant.", 403);
  const query = async <T>(sql: string) => (await db.prepare(sql).bind(tenant).all<T>()).results;
  const rows = async <K extends Exclude<keyof InstitutionWorkspace, "admin">>(sql: string) =>
    query<InstitutionWorkspace[K][number]>(sql);
  const all: InstitutionWorkspace = {
    admin,
    units: await rows<"units">(
      "SELECT id,kind,name,parent,period,owner,retired FROM institution_units WHERE tenant=? ORDER BY name",
    ),
    people: await rows<"people">(
      "SELECT id,display_name name,email FROM harbor_learners WHERE tenant_id=? ORDER BY name,id",
    ),
    sections: await rows<"sections">(
      "SELECT id,title name,source_kind source,source_id external,updated_at synced FROM sections WHERE tenant_id=? ORDER BY title",
    ),
    exams: await rows<"exams">(
      "SELECT a.id,a.title name,e.course,e.expected,s.published IS NOT NULL published FROM assignments a JOIN assessments t ON t.id=a.assessment_id LEFT JOIN institution_exams e ON e.assignment=a.id LEFT JOIN exam_schedules s ON s.assignment_id=a.id WHERE t.tenant_id=? ORDER BY a.title,a.updated_at DESC",
    ),
    members: await rows<"members">(
      "SELECT m.section_id section,m.learner_id learner FROM section_memberships m JOIN sections s ON s.id=m.section_id JOIN harbor_learners l ON l.id=m.learner_id AND l.tenant_id=s.tenant_id WHERE s.tenant_id=? AND m.status='active' AND m.role IN ('learner','student')",
    ),
    links: await rows<"links">(
      "SELECT m.course,m.cohort FROM institution_courses m JOIN institution_units o ON m.course=o.id WHERE o.tenant=?",
    ),
    classes: await rows<"classes">(
      "SELECT m.course,m.section FROM institution_sections m JOIN institution_units o ON m.course=o.id WHERE o.tenant=?",
    ),
    policies: await rows<"policies">(
      "SELECT scope,minutes,readiness FROM institution_policies WHERE tenant=?",
    ),
    grants: await rows<"grants">(
      "SELECT id,scope,actor,role,issuer,expires,revoked,issued FROM (SELECT * FROM institution_grants UNION ALL SELECT * FROM support_grants) WHERE tenant=? ORDER BY issued DESC",
    ),
    history: await rows<"history">(
      "SELECT at,actor,operation,scope,summary FROM institution_history WHERE tenant=? ORDER BY id DESC LIMIT 200",
    ),
  };
  const effects = await query<{ id: string; target: string; room: string | null }>(`
 SELECT id,cohort target,NULL room FROM institution_program_roles WHERE tenant=?1 AND role IN ('manager','approver','advisor','lead')
 UNION ALL SELECT id,assignment,NULL FROM institution_exam_roles WHERE tenant=?1 AND role!='invigilator'
 UNION ALL SELECT g.id,g.assignment,json_extract(r.value,'$.name') FROM institution_exam_roles g
 JOIN exam_schedules s ON s.assignment_id=g.assignment,json_each(s.published,'$.plan.rooms') r
 WHERE g.tenant=?1 AND g.role='invigilator' AND EXISTS (SELECT 1 FROM json_each(r.value,'$.supervisors') WHERE value=g.actor)`);
  const names = new Map([...all.units, ...all.exams].map((u) => [u.id, u.name]));
  for (const g of all.grants) {
    if (g.role === "support") continue;
    g.effects = effects
      .filter((e) => e.id === g.id)
      .map((e) => [names.get(e.target), e.room].filter(Boolean).join(" · "));
  }
  if (admin) {
    all.grants.push(
      ...(await rows<"grants">(
        "SELECT id,coalesce(assignment_id,'campus') scope,learner_id actor,role,'Existing staff access' issuer,expires_at expires,revoked_at revoked,created_at issued FROM staff_grants WHERE tenant_id=?",
      )),
    );
    all.grants.push(
      ...(await rows<"grants">(
        "SELECT 'legacy:'||a.program||':'||a.actor id,a.program scope,a.actor,a.role,'Existing advising' issuer,NULL expires,NULL revoked,'' issued FROM advising_staff a JOIN sections s ON s.id=a.program WHERE s.tenant_id=?",
      )),
    );
    return all;
  }
  // A program manager may reconcile their slice of a shared class, never its other seats or totals.
  const programs = new Set(
    all.units
      .filter(
        (u) =>
          u.kind === "program" &&
          !u.retired &&
          (managed.includes(u.id) || managed.includes(u.parent ?? "")),
      )
      .map((u) => u.id),
  );
  const cohorts = new Set(
    all.units
      .filter(
        (u) =>
          u.kind === "cohort" &&
          !u.retired &&
          programs.has(u.parent ?? "") &&
          !all.units.some((t) => t.id === u.period && t.retired),
      )
      .map((u) => u.id),
  );
  const courses = new Set(all.links.filter((l) => cohorts.has(l.cohort)).map((l) => l.course));
  const people = new Set(all.members.filter((m) => cohorts.has(m.section)).map((m) => m.learner));
  const visibleSections = new Set(
    all.members.filter((m) => people.has(m.learner)).map((m) => m.section),
  );
  const classes = all.classes.filter(
    (m) => courses.has(m.course) && visibleSections.has(m.section),
  );
  const sections = new Set([...cohorts, ...classes.map((m) => m.section)]);
  const allowed = new Set([...programs, ...cohorts, ...managed]);
  const grants = all.grants
    .filter((g) => allowed.has(g.scope))
    .map((g) => ({
      ...g,
      effects: ["scheduler", "scorer", "coordinator"].includes(g.role) ? undefined : g.effects,
    }));
  const units = all.units.filter((u) => allowed.has(u.id) || courses.has(u.id));
  const periods = new Set(units.map((u) => u.period));
  return {
    admin,
    units: [
      ...units.map((u) => ({ ...u, owner: null })),
      ...all.units.filter((u) => periods.has(u.id)),
    ],
    members: all.members.filter((m) => people.has(m.learner) && sections.has(m.section)),
    sections: all.sections.filter((s) => sections.has(s.id)),
    people: all.people.filter((p) => people.has(p.id) || grants.some((g) => g.actor === p.id)),
    links: all.links.filter((l) => cohorts.has(l.cohort)),
    classes,
    exams: [],
    policies: all.policies.filter((p) => allowed.has(p.scope) || p.scope === "campus"),
    grants,
    history: all.history.filter((h) => h.actor === actor && allowed.has(h.scope)),
  };
}
