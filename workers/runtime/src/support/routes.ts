import {
  teams,
  type SupportSettings,
  type SupportQueue,
  type QueueCase,
} from "@harbor/attempt-protocol";
import { requireHarborSessionContext } from "../routes/auth/session";
import { readStaffPrincipal } from "../staff/authorization";
import type { AppContext } from "../routes/hono-utils";
import { readJsonObject } from "../routes/route-request-utils";
import { reject } from "../institution/catalog";
import { conversation, event, ref } from "./intake";
import { diagnose } from "./diagnostics";

export async function studentHelp(c: AppContext) {
  c.header("Cache-Control", "private, no-store");
  const { learner } = await requireHarborSessionContext(c.req.raw, c.env);
  const b = await readJsonObject(c.req.raw);
  const db = c.env.HARBOR_DB;
  let exam = typeof b.assignment === "string" ? b.assignment : null;
  if (typeof b.practice === "string" && b.practice) {
    exam = await db
      .prepare("SELECT assignment_id FROM readiness_checks WHERE learner_id=? AND practice_id=?")
      .bind(learner.id, String(b.practice))
      .first<string>("assignment_id");
    if (!exam) reject("Practice unavailable.", 403);
  }
  const ticket = await conversation(
    db,
    learner.tenantId,
    learner.id,
    exam,
    b.send === true ? { symptom: String(b.symptom), urgency: String(b.urgency) } : undefined,
  );
  return c.json({ ticket });
}
export async function desk(c: AppContext) {
  c.header("Cache-Control", "private, no-store");
  const principal = await readStaffPrincipal(c.req.raw, c.env);
  const { tenantId: tenant, learnerId: actor } = principal;
  const db = c.env.HARBOR_DB,
    b = await readJsonObject(c.req.raw);
  const field = (key: string) => (typeof b[key] === "string" ? b[key].trim() : "");
  const action = field("action");
  const admin = principal.grants.some((g) => g.role === "tenant-administrator" && !g.assignmentId);
  const authorized =
    admin ||
    !!(await db
      .prepare("SELECT 1 FROM active_support WHERE tenant=? AND actor=?")
      .bind(tenant, actor)
      .first());
  if (action === "access") return c.json({ authorized });
  if (!authorized) reject("Desk access required.", 403);
  const now = new Date().toISOString();
  const settings = (await db
    .prepare("SELECT coverage,target,retention FROM support_settings WHERE tenant=?")
    .bind(tenant)
    .first<SupportSettings>()) ?? { coverage: "Coverage unconfirmed", target: 10, retention: 30 };
  if (action === "settings" || action === "purge") {
    if (!admin) reject("Administrator required.", 403);
    if (action === "settings") {
      const coverage = field("coverage"),
        target = Number(b.target),
        retention = Number(b.retention);
      if (
        !coverage ||
        coverage.length > 120 ||
        !Number.isInteger(target) ||
        target < 1 ||
        target > 1440 ||
        !Number.isInteger(retention) ||
        retention < 1 ||
        retention > 3650
      )
        reject("Check coverage, response minutes and retention days.");
      await db
        .prepare("INSERT OR REPLACE INTO support_settings VALUES (?,?,?,?)")
        .bind(tenant, coverage, target, retention)
        .run();
    } else {
      const cutoff = new Date(Date.now() - settings.retention * 86400000).toISOString();
      await db.batch([
        db.prepare("DELETE FROM support_cases WHERE tenant=? AND resolved<?").bind(tenant, cutoff),
        db
          .prepare(
            "DELETE FROM support_incidents WHERE tenant=? AND resolved<? AND NOT EXISTS(SELECT 1 FROM support_cases WHERE incident=support_incidents.id)",
          )
          .bind(tenant, cutoff),
        db.prepare("DELETE FROM support_exports WHERE tenant=? AND at<?").bind(tenant, cutoff),
      ]);
    }
    return c.json({ ok: true });
  }
  const schools = (
    await db
      .prepare(
        "SELECT id,name FROM institution_units WHERE tenant=? AND kind='school' AND retired IS NULL AND (? OR id IN (SELECT scope FROM active_support WHERE actor=?)) ORDER BY name",
      )
      .bind(tenant, Number(admin), actor)
      .all<SupportQueue["schools"][number]>()
  ).results;
  const ids = JSON.stringify(schools.map((s) => s.id));
  const exams = (
    await db
      .prepare(
        "SELECT a.id,a.title name,o.parent school FROM institution_exams e JOIN assignments a ON a.id=e.assignment JOIN institution_units o ON o.id=e.course WHERE o.tenant=? AND o.parent IN (SELECT value FROM json_each(?)) ORDER BY name",
      )
      .bind(tenant, ids)
      .all<SupportQueue["exams"][number]>()
  ).results;
  const agents = (
    await db
      .prepare(
        `SELECT DISTINCT l.id,l.display_name name,g.scope school FROM active_support g JOIN harbor_learners l ON l.id=g.actor WHERE g.tenant=? AND g.scope IN (SELECT value FROM json_each(?))`,
      )
      .bind(tenant, ids)
      .all<SupportQueue["agents"][number]>()
  ).results;
  if (admin) agents.push({ id: actor, name: principal.displayName, school: null });
  if (action === "assist") {
    const assignment = field("assignment"),
      exam = exams.find((e) => e.id === assignment);
    if (!exam && !admin) reject("Choose a school exam.", 403);
    const learner = await db
      .prepare(
        `SELECT id FROM harbor_learners WHERE tenant_id=?1 AND (id=?2 OR email=?2) AND (?3 OR id IN (SELECT learner FROM institution_exam_people WHERE assignment=?4) OR id IN (SELECT m.learner_id FROM institution_scope s JOIN section_memberships m ON m.section_id=s.cohort WHERE s.school=?5 AND m.status='active'))`,
      )
      .bind(tenant, field("learner"), Number(admin), assignment, exam?.school ?? null)
      .first<string>("id");
    if (!learner) reject("Account unavailable. Refer to the campus registrar.", 404);
    const ticket = await conversation(db, tenant, learner, assignment || null, {
      actor,
      school: exam?.school ?? null,
      symptom: field("symptom"),
      urgency: field("urgency"),
    });
    return c.json({ id: ticket?.id });
  }
  const cases = (
    await db
      .prepare(
        `SELECT t.*,u.name unit,l.display_name name,a.title exam,i.resolved recovered FROM support_cases t JOIN harbor_learners l ON l.id=t.learner AND l.tenant_id=t.tenant LEFT JOIN assignments a ON a.id=t.assignment LEFT JOIN institution_units u ON u.id=t.school LEFT JOIN support_incidents i ON i.id=t.incident WHERE t.tenant=? AND (? OR t.school IN (SELECT value FROM json_each(?))) ORDER BY t.resolved IS NOT NULL,t.waiting IS NULL,t.waiting,t.updated DESC`,
      )
      .bind(tenant, Number(admin), ids)
      .all<QueueCase>()
  ).results;
  if (action === "queue")
    return c.json({ cases, schools, exams, settings, agents, admin, actor } satisfies SupportQueue);
  const find = (id: string) => cases.find((t) => t.id === id) ?? reject("Case unavailable.", 404);
  const ticket = find(field("id")),
    id = ticket.id;
  if (action === "detail" || action === "export") {
    const report = await diagnose(c.env, tenant, ticket);
    if (action === "detail") return c.json(report);
    await db
      .prepare("INSERT INTO support_exports(tenant,ticket,actor,at) VALUES (?,?,?,?)")
      .bind(tenant, id, actor, now)
      .run();
    const { signals, events, metrics, audit } = report;
    return c.json({
      id,
      exported: now,
      urgency: ticket.urgency,
      symptom: ticket.symptom,
      metrics,
      signals: signals
        .filter((s) => s.label !== "Supervision")
        .map((s) =>
          s.label === "Submission receipt"
            ? { ...s, value: s.value === "Unconfirmed" ? s.value : "Confirmed" }
            : s,
        ),
      events: events.map(({ kind, at }) => ({ kind, at })),
      audit: audit.map(({ action, at }) => ({ action, at })),
    });
  }
  const text = field("text");
  const writes: D1PreparedStatement[] = [];
  function record(t: QueueCase, kind: string, detail: string) {
    writes.push(event(db, t.id, now, actor, kind, detail));
  }
  if (action === "group") {
    const group = [...new Set([id, ...(Array.isArray(b.ids) ? b.ids.map(String) : [])])].map(find);
    if (
      !ticket.assignment ||
      group.length < 2 ||
      group.some(
        (t) =>
          t.room !== ticket.room ||
          t.assignment !== ticket.assignment ||
          t.school !== ticket.school ||
          t.resolved ||
          t.incident,
      )
    )
      reject("Select open cases in one sitting and room.");
    const key = ref();
    writes.push(
      db
        .prepare("INSERT INTO support_incidents VALUES(?,?,?,?,?,?,NULL)")
        .bind(key, tenant, ticket.school, ticket.assignment, ticket.room, now),
    );
    for (const t of group) {
      writes.push(
        db.prepare("UPDATE support_cases SET incident=?,updated=? WHERE id=?").bind(key, now, t.id),
      );
      record(t, "Linked", key);
    }
  } else if (action === "recover" || action === "broadcast") {
    if (!ticket.incident || ticket.recovered) reject("Select an open incident.");
    const recovering = action === "recover";
    if (recovering)
      writes.push(
        db.prepare("UPDATE support_incidents SET resolved=? WHERE id=?").bind(now, ticket.incident),
      );
    else if (!text || text.length > 500) reject("Enter a short operational update.");
    for (const t of cases.filter((t) => t.incident === ticket.incident)) {
      if (recovering) record(t, "Room recovered", ticket.incident);
      else if (!t.resolved) {
        record(t, "Reply", text);
        writes.push(
          db
            .prepare("UPDATE support_cases SET waiting=NULL,handoff=NULL,updated=? WHERE id=?")
            .bind(now, t.id),
        );
      }
    }
  } else {
    if (ticket.resolved) reject("This case is closed.");
    if (action === "unblock") {
      writes.push(
        db.prepare("UPDATE support_cases SET urgency='Routine',updated=? WHERE id=?").bind(now, id),
      );
      record(ticket, "Unblocked", "Student can continue");
    } else if (action === "accept") {
      writes.push(
        db
          .prepare("UPDATE support_cases SET owner=?,handoff=NULL,updated=? WHERE id=?")
          .bind(actor, now, id),
      );
      record(ticket, "Accepted", principal.displayName);
    } else {
      if (!text || text.length > 500) reject("Enter up to 500 characters.");
      if (action === "handoff") {
        const owner = field("owner") || null,
          team = field("team");
        if (
          !teams.some((t) => t === team) ||
          (owner &&
            !agents.some((a) => a.id === owner && (!a.school || a.school === ticket.school)))
        )
          reject("Choose an available team or agent.");
        writes.push(
          db
            .prepare("UPDATE support_cases SET team=?,owner=?,handoff=?,updated=? WHERE id=?")
            .bind(team, owner, now, now, id),
        );
        record(ticket, "Handoff", team + " · " + (owner ?? "Unassigned") + " · " + text);
      } else if (action === "note") {
        record(ticket, "Private note", text);
      } else if (action === "resolve" || action === "reply") {
        record(ticket, "Reply", text);
        const close = action === "resolve";
        if (close) record(ticket, "Resolved", "Case closed");
        writes.push(
          db
            .prepare(
              "UPDATE support_cases SET updated=?,waiting=NULL,resolved=?,handoff=NULL,owner=? WHERE id=?",
            )
            .bind(now, close ? now : null, actor, id),
        );
      } else reject("Choose a support action.");
    }
  }
  await db.batch(writes);
  return c.json({ id });
}
