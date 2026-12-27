import { dayTasks, dayUpdates, dayReport, type DayRoom } from "@harbor/attempt-protocol";
import type { AppContext } from "../routes/hono-utils";
import { readJsonObject } from "../routes/route-request-utils";
import { readStaffPrincipal } from "../staff/authorization";
import { event } from "../support/intake";
import { reject } from "./catalog";
import { dayView } from "./day-view";

function ready(room: DayRoom) {
  const valid = (id: string | null) => room.operators.some((o) => o.id === id);
  return (
    room.seats.every(
      (s) =>
        !(s.needs || s.flags.length) ||
        (valid(s.owner) && s.task && (!s.finish || valid(s.holder))),
    ) && room.incidents.every((i) => i.resolved || (valid(i.owner) && i.task))
  );
}
export async function examDay(c: AppContext) {
  c.header("Cache-Control", "private, no-store");
  const staff = await readStaffPrincipal(c.req.raw, c.env);
  const db = c.env.HARBOR_DB;
  const body = await readJsonObject(c.req.raw);
  const field = (k: string) => (typeof body[k] === "string" ? body[k].trim() : "");
  const view = await dayView(db, staff, field("day"));
  const { day, actor, tenant, rooms, refreshed: now } = view;
  const kind = field("kind");
  if (kind === "View") return c.json(view);
  if (kind === "Closeout" || kind === "Handoff") {
    if (!rooms.length || rooms.some((r) => !ready(r)))
      reject(
        "Assign an owner and next action to each outstanding seat and incident. Record who holds each pending device.",
        409,
      );
    const list = [...new Set(rooms.map((r) => r.exam))];
    await db
      .prepare(
        "INSERT INTO day_editions(tenant,day,actor,at,kind,exams,snapshot) VALUES(?,?,?,?,?,?,?)",
      )
      .bind(
        tenant,
        day,
        actor,
        now,
        kind,
        JSON.stringify(list),
        JSON.stringify(dayReport(view, kind === "Handoff")),
      )
      .run();
    return c.json({ saved: true });
  }
  if (kind === "Report" || kind === "Accept") {
    const edition = view.editions.find((e) => e.id === body.edition);
    if (!edition) reject("Edition unavailable.", 403);
    if (kind === "Report") {
      const snapshot = await db
        .prepare("SELECT snapshot FROM day_editions WHERE id=? AND tenant=?")
        .bind(edition.id, tenant)
        .first<string>("snapshot");
      if (!snapshot) reject("Report unavailable.", 404);
      return c.json({ edition, ...JSON.parse(snapshot) });
    }
    if (edition.kind !== "Handoff" || edition.accepted || actor === edition.actor)
      reject("A different authorized lead must accept a pending handoff.", 409);
    await db
      .prepare("INSERT INTO day_acceptances VALUES(?,?,?)")
      .bind(edition.id, actor, now)
      .run();
    return c.json({ saved: true });
  }
  const r = rooms.find((r) => r.exam === body.exam && r.room === body.room);
  if (!r) reject("Room unavailable.", 403);
  const { room, exam } = r;
  const owner = field("owner"),
    task = field("task"),
    holder = field("holder");
  const valid = (id: string) => r.operators.some((o) => o.id === id);
  const duty = () => {
    if (!valid(owner) || !dayTasks.some((t) => t === task))
      reject("Choose an assigned operator and next action.");
  };
  const writes: D1PreparedStatement[] = [];
  function record(
    incident: string | null,
    learner: string | null,
    reference: string | null = null,
  ) {
    writes.push(
      db
        .prepare(`INSERT INTO day_actions(tenant,day,exam,room,seat,incident,actor,at,kind,owner,task,holder,reference,attempt)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,(SELECT id FROM attempt_entries WHERE assignment_id=? AND actor_kind='student-learner' AND actor_id=? ORDER BY created_at DESC LIMIT 1))`)
        .bind(
          tenant,
          day,
          exam,
          room,
          learner,
          incident,
          actor,
          now,
          kind,
          owner || null,
          task || null,
          kind === "Assign" && holder ? holder : null,
          reference,
          exam,
          learner,
        ),
    );
  }
  if (kind === "Cover") {
    duty();
    const seats = r.seats.filter((s) => s.needs && !s.owner && !s.finish).map((s) => s.learner);
    if (!seats.length) reject("No unassigned seats without a pending device.");
    writes.push(
      db
        .prepare(`INSERT INTO day_actions(tenant,day,exam,room,seat,actor,at,kind,owner,task)
 SELECT ?,?,?,?,value,?,?,'Assign',?,? FROM json_each(?)`)
        .bind(tenant, day, exam, room, actor, now, owner, task, JSON.stringify(seats)),
    );
  } else if (
    ["Assign", "Lost", "Break", "Check contact", "Voided", "Deferred", "Restore"].includes(kind)
  ) {
    const seat = r.seats.find((s) => s.learner === body.learner);
    if (!seat) reject("Seat unavailable.", 403);
    const decision = ["Voided", "Deferred", "Restore"].includes(kind);
    if (decision) {
      if (!view.admin) reject("Only an administrator can record an authorized decision.", 403);
      if (!/^[a-zA-Z0-9_.-]{3,64}$/.test(field("reference")))
        reject("Enter the authorization record ID.");
      if ((kind === "Voided" && !seat.started) || (kind === "Deferred" && seat.started))
        reject("Check the attempt before recording this decision.");
    } else if (kind === "Assign") {
      duty();
      if ((holder && !valid(holder)) || (seat.finish && !holder))
        reject("Choose the device custodian.");
    } else if (seat.state !== "Started") reject("Contact checks require a started seat.");
    record(null, seat.learner, decision ? field("reference") : null);
  } else {
    const incident = r.incidents.find((i) => i.id === body.incident && !i.resolved);
    if (!incident && kind !== "Open") reject("Select an open room incident.", 403);
    const id = incident?.id ?? crypto.randomUUID();
    if (kind === "Open" || kind === "Take") {
      duty();
      if (kind === "Open") {
        const category = field("category");
        if (
          !["Connection", "Device", "Room disruption", "Submission", "Sign-in"].includes(category)
        )
          reject("Choose an incident category.");
        writes.push(
          db
            .prepare(
              "INSERT INTO exam_incidents(id,assignment_id,room,category,reporter,opened,owner,acknowledged,notes) VALUES(?,?,?,?,?,?,?,?,?)",
            )
            .bind(id, exam, room, category, actor, now, owner, now, "Exam office"),
        );
      } else
        writes.push(
          db
            .prepare(
              "UPDATE exam_incidents SET acknowledged=coalesce(acknowledged,?),owner=? WHERE id=?",
            )
            .bind(now, owner, id),
        );
      record(id, null);
    } else if (kind === "Link") {
      const ticket = r.seats
        .filter((s) => !incident?.learner || incident.learner === s.learner)
        .flatMap((s) => s.cases)
        .find((t) => t.id === body.ticket);
      if (!ticket || ticket.incident) reject("Choose an unlinked open case in this room.");
      writes.push(
        db.prepare("INSERT INTO day_links VALUES(?,?)").bind(id, ticket.id),
        event(db, ticket.id, now, actor, "Room incident linked", id),
      );
    } else if (kind === "Resolve") {
      if (!incident?.acknowledged) reject("Acknowledge the escalation first.");
      writes.push(
        db
          .prepare("UPDATE exam_incidents SET resolved=?,resolution=? WHERE id=?")
          .bind(now, "Room recovery confirmed by " + actor, id),
      );
      for (const ticket of incident.tickets)
        writes.push(event(db, ticket, now, actor, "Room recovered", id));
    } else if (kind === "Preview" || kind === "Notify") {
      const message = field("message");
      if (!dayUpdates.some((t) => t === message)) reject("Choose a staff update.");
      const recipients = r.supervisors;
      const token = JSON.stringify([exam, room, id, message, recipients]);
      if (kind === "Preview") return c.json({ recipients, message, token });
      if (token !== body.token) reject("Preview recipients again.", 409);
      for (const p of recipients)
        writes.push(
          db
            .prepare(
              "INSERT INTO day_notices(incident,actor,sent,message,recipient,failed) VALUES(?,?,?,?,?,?)",
            )
            .bind(id, actor, now, message, p.id, Number(!p.name)),
        );
      if (!writes.length) reject("No supervisor assigned. Call the staffed desk.", 409);
    } else reject("Unknown exam day action.");
  }
  await db.batch(writes);
  return c.json({ saved: true });
}
