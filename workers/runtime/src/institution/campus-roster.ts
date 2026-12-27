import { resolveLtiNrpsRoster, type Member } from "@longsightgroup/lti-tool";
import type { Connection } from "@harbor/attempt-protocol";
import type { Env } from "../env";
import { getTenantLtiToolForSession } from "../lti/tenant-routing";
import { reject } from "./catalog";

export function rosterPeople(members: Member[]) {
  if (
    !Array.isArray(members) ||
    members.some(
      (m) =>
        !m?.userId?.trim() ||
        !Array.isArray(m.roles) ||
        !m.roles.length ||
        !m.roles.every((r) => typeof r === "string" && r.trim()),
    )
  )
    reject("The course returned incomplete identity or role data.");
  const people = new Map<string, { subject: string; name: string; email: string | null }>();
  const conflicts = new Set<string>();
  for (const m of resolveLtiNrpsRoster(members).learnerMembers) {
    if (m.status.toLowerCase() !== "active") continue;
    const prior = people.get(m.userId);
    if (prior && prior.email && m.email && prior.email !== m.email) conflicts.add(m.userId);
    people.set(m.userId, { subject: m.userId, name: m.displayName, email: m.email || null });
  }
  return {
    people: [...people.values()].sort((a, b) => a.subject.localeCompare(b.subject)),
    conflicts: [...conflicts],
  };
}

export async function readRoster(env: Env, c: Connection) {
  const row = await env.HARBOR_DB.prepare(
    `SELECT session,r.issuer FROM campus_launches l JOIN lti_registrations r ON r.id=l.registration WHERE registration=? AND context=? AND subject=? AND kind!='Student' AND roster=1 ORDER BY at DESC LIMIT 1`,
  )
    .bind(c.registration, c.context, c.subject)
    .first<{ session: string; issuer: string }>();
  if (!row) reject("Grant roster access and reopen the course as its instructor.", 409);
  const tool = await getTenantLtiToolForSession(env, row.session);
  const session = await tool.getSession(row.session);
  if (
    !session ||
    session.context.id !== c.context ||
    session.user.id !== c.subject ||
    (!session.isInstructor && !session.isAdmin)
  )
    reject("Reopen the course as its instructor.", 409);
  const result = await tool
    .createAdvantage(session)
    .getMembers()
    .catch(() => null);
  if (!result?.success)
    reject("Roster read failed. Check the roster grant and reopen the course.", 502);
  return { issuer: row.issuer, members: result.data };
}

export async function enrollment(
  db: D1Database,
  tenant: string,
  c: Connection,
  issuer: string,
  members: Member[],
  at: string,
  links: Record<string, string> = {},
) {
  const { people, conflicts } = rosterPeople(members);
  const issues = conflicts.map((s) => "Conflicting records for " + s);
  if (
    await db
      .prepare(
        "SELECT 1 FROM learner_identities i JOIN harbor_learners l ON l.id=i.learner_id WHERE i.issuer=? AND i.provider_kind='lti' AND i.subject IN (SELECT value FROM json_each(?)) AND l.tenant_id<>? LIMIT 1",
      )
      .bind(issuer, JSON.stringify(people.map((p) => p.subject)), tenant)
      .first()
  )
    issues.push("A subject belongs to another institution. Review the platform mapping.");
  const known = (
    await db
      .prepare(`SELECT l.id,l.display_name name,l.email,i.subject,m.status,
 EXISTS(SELECT 1 FROM attempt_entries a WHERE a.assignment_id=?3 AND a.actor_id=l.id AND a.actor_kind='student-learner') work
 FROM harbor_learners l LEFT JOIN learner_identities i ON i.learner_id=l.id AND i.issuer=?2 AND i.provider_kind='lti'
 LEFT JOIN section_memberships m ON m.learner_id=l.id AND m.section_id=?4 WHERE l.tenant_id=?1 ORDER BY l.id`)
      .bind(tenant, issuer, c.exam, c.section)
      .all<{
        id: string;
        name: string;
        email: string | null;
        subject: string | null;
        status: string | null;
        work: number;
      }>()
  ).results;
  if (!members.length)
    issues.push(
      "Empty course response. Confirm the placement and roster grant before replacing enrollment.",
    );
  const bySubject = new Map(known.filter((k) => k.subject).map((k) => [k.subject, k]));
  for (const subject of Object.keys(links))
    if (!people.some((p) => p.subject === subject))
      issues.push("Select a subject in the current roster.");
  const changes: string[] = [];
  const reviewSubjects: { subject: string; name: string }[] = [];
  const byId = new Map(known.map((k) => [k.id, k]));
  const emails = new Set(known.flatMap((k) => (k.email ? [k.email.toLowerCase()] : [])));
  const incoming = new Set<string>();
  const entries = people.map((p) => {
    const established = bySubject.get(p.subject);
    const linked = Object.hasOwn(links, p.subject);
    const id = links[p.subject];
    const distinct = linked && id === "distinct";
    const chosen = linked && id ? byId.get(id) : undefined;
    if (linked && (established || (!distinct && (!chosen || chosen.subject))))
      issues.push("Review the existing link for " + p.subject);
    const prior = established ?? chosen;
    if (!prior && !distinct && p.email && emails.has(p.email.toLowerCase())) {
      reviewSubjects.push({ subject: p.subject, name: p.name });
      issues.push("Resolve the shared email for " + p.name + " · " + p.subject);
    }
    if (chosen)
      changes.push(
        "Preserve assignments and accommodations for " + chosen.name + " · " + chosen.id,
      );
    if (distinct) changes.push("Create a separate identity · " + p.subject);
    if (prior && incoming.has(prior.id)) issues.push("More than one subject for " + prior.name);
    if (prior) incoming.add(prior.id);
    if (!prior || prior.status !== "active")
      changes.push((chosen ? "Link " + chosen.name + " to " : "Add ") + p.name + " · " + p.subject);
    else if (prior.name !== p.name || prior.email !== p.email)
      changes.push("Update profile · " + p.subject + " · " + p.name);
    return { ...p, id: prior?.id ?? null };
  });
  for (const k of known)
    if (k.status === "active" && !incoming.has(k.id))
      changes.push("Withdraw " + k.name + " · " + k.id + (k.work ? " · retain attempt" : ""));
  changes.unshift(members.length + " course rows · " + entries.length + " active students");
  const values = JSON.stringify(
    entries.map((p) => ({ ...p, id: p.id ?? "learner_" + crypto.randomUUID() })),
  );
  const writes = [
    db
      .prepare(`INSERT INTO harbor_learners(id,tenant_id,display_name,email,created_at,updated_at)
 SELECT value->>'id',?2,value->>'name',value->>'email',?3,?3 FROM json_each(?1) WHERE true
 ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name,email=excluded.email,updated_at=excluded.updated_at`)
      .bind(values, tenant, at),
    db
      .prepare(`INSERT INTO learner_identities(id,learner_id,provider_kind,issuer,subject,email,display_name,created_at,updated_at)
 SELECT lower(hex(randomblob(16))),value->>'id','lti',?2,value->>'subject',value->>'email',value->>'name',?3,?3 FROM json_each(?1) WHERE true
 ON CONFLICT(provider_kind,issuer,subject) DO UPDATE SET email=excluded.email,display_name=excluded.display_name,updated_at=excluded.updated_at`)
      .bind(values, issuer, at),
    db
      .prepare(
        "UPDATE section_memberships SET status='inactive',updated_at=? WHERE section_id=? AND role='learner'",
      )
      .bind(at, c.section),
    db
      .prepare(`INSERT INTO section_memberships(id,section_id,learner_id,role,status,created_at,updated_at)
 SELECT lower(hex(randomblob(16))),?2,value->>'id','learner','active',?3,?3 FROM json_each(?1) WHERE true
 ON CONFLICT(section_id,learner_id) DO UPDATE SET status='active',updated_at=excluded.updated_at`)
      .bind(values, c.section, at),
    db.prepare("UPDATE campus_courses SET synced=? WHERE exam=?").bind(at, c.exam),
  ];
  return { changes, issues, entries, writes, reviewSubjects };
}
