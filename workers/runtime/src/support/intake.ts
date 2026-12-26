import {
  symptoms,
  urgencies,
  teams,
  type SupportCase,
  type StudentTicket,
} from "@harbor/attempt-protocol";
import { reject } from "../institution/catalog";
import { schedule } from "../scheduling/store";
export const ref = () => crypto.randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase();
export function event(
  db: D1Database,
  ticket: string,
  at: string,
  actor: string,
  kind: string,
  detail: string,
) {
  return db
    .prepare("INSERT INTO support_events(ticket,at,actor,kind,detail) VALUES(?,?,?,?,?)")
    .bind(ticket, at, actor, kind, detail);
}
export async function placement(db: D1Database, tenant: string, id: string, learner: string) {
  const row = await db
    .prepare(
      `SELECT u.parent school,a.title,a.status FROM assignments a JOIN assessments x ON x.id=a.assessment_id LEFT JOIN institution_exams e ON e.assignment=a.id LEFT JOIN institution_units u ON u.id=e.course WHERE a.id=? AND x.tenant_id=?`,
    )
    .bind(id, tenant)
    .first<{ school: string | null; title: string; status: string }>();
  if (!row) reject("Exam unavailable.", 403);
  const { live } = await schedule(db, id);
  const seat = live && Object.hasOwn(live.seats, learner) ? live.seats[learner] : null;
  const eligible = !!(await db
    .prepare(
      "SELECT 1 FROM assignment_learner_targets WHERE assignment_id=?1 AND learner_id=?2 UNION ALL SELECT 1 FROM assignment_section_targets t JOIN section_memberships m ON m.section_id=t.section_id WHERE t.assignment_id=?1 AND m.learner_id=?2 AND m.status='active' LIMIT 1",
    )
    .bind(id, learner)
    .first());
  return { ...row, room: seat?.name ?? (live ? "Unassigned" : "Assignment"), eligible, seat };
}
export async function conversation(
  db: D1Database,
  tenant: string,
  learner: string,
  assignment: string | null,
  request?: {
    symptom: string;
    urgency: string;
    actor?: string;
    attempt?: string;
    school?: string | null;
    source?: string;
  },
): Promise<StudentTicket | undefined> {
  let ticket = await db
    .prepare(
      "SELECT * FROM support_cases WHERE tenant=? AND learner=? AND assignment IS ? ORDER BY updated DESC LIMIT 1",
    )
    .bind(tenant, learner, assignment)
    .first<SupportCase>();
  if (request) {
    const { symptom, urgency, actor } = request;
    if (!symptoms.some((s) => s === symptom) || !urgencies.some((s) => s === urgency))
      reject("Select a symptom and urgency.");
    const info = assignment ? await placement(db, tenant, assignment, learner) : null;
    if (!actor && info && !info.eligible && !info.seat && !request.attempt && !ticket)
      reject("Use general help for a missing exam.", 403);
    const school = info?.school ?? request.school ?? null;
    if (actor && school !== request.school) reject("School unavailable.", 403);
    if (ticket && ticket.school !== school) ticket = null;
    const at = new Date().toISOString(),
      id = ticket?.id ?? ref();
    const writes: D1PreparedStatement[] = [];
    if (ticket) {
      const priority = urgency;
      writes.push(
        db
          .prepare(
            "UPDATE support_cases SET updated=?,waiting=coalesce(waiting,?),resolved=NULL,symptom=?,urgency=?,attempt=coalesce(?,attempt),room=? WHERE id=?",
          )
          .bind(at, at, symptom, priority, request.attempt ?? null, info?.room ?? "Unassigned", id),
      );
      if (ticket.resolved) writes.push(event(db, id, at, learner, "Reopened", symptom));
    } else {
      const team =
        symptom === symptoms[2] ? teams[2] : info && !info.eligible ? teams[1] : teams[0];
      writes.push(
        db
          .prepare(
            "INSERT INTO support_cases(id,tenant,school,assignment,learner,room,symptom,urgency,team,opened,updated,waiting,attempt) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
          )
          .bind(
            id,
            tenant,
            school,
            assignment,
            learner,
            info?.room ?? "Unassigned",
            symptom,
            urgency,
            team,
            at,
            at,
            at,
            request.attempt ?? null,
          ),
      );
    }
    writes.push(
      event(db, id, at, actor ?? learner, actor ? "Assisted intake" : "Request", symptom),
    );
    if (!ticket || ticket.resolved || ticket.urgency !== urgency)
      writes.push(
        event(
          db,
          id,
          at,
          actor ?? learner,
          urgency === urgencies[2] ? "Unblocked" : "Blocked",
          urgency,
        ),
      );
    if (request.source) writes.push(event(db, id, at, learner, "Supervisor alert", request.source));
    await db.batch(writes);
    ticket = await db
      .prepare("SELECT * FROM support_cases WHERE id=?")
      .bind(id)
      .first<SupportCase>();
  }
  if (!ticket) return;
  const { id, team, updated, resolved } = ticket;
  const messages = (
    await db
      .prepare(
        "SELECT at,kind,detail FROM support_events WHERE ticket=? AND kind IN ('Request','Assisted intake','Reply','Resolved') ORDER BY id",
      )
      .bind(id)
      .all<StudentTicket["messages"][number]>()
  ).results;
  return { id, team, updated, resolved, messages };
}
