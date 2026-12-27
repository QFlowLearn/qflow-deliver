import type {
  DayView,
  DayRoom,
  DaySeat,
  DayIncident,
  DayNotice,
  DayCase,
  DayPerson,
  DayEdition,
  Contact,
  StudentSitting,
} from "@harbor/attempt-protocol";
import type { StaffPrincipal } from "../staff/authorization";
import type { Publication } from "../scheduling/store";
import { reject } from "./catalog";

export const canCoordinate = (staff: StaffPrincipal) =>
  staff.grants.some(
    (g) => g.delegation === "coordinator" || (!g.assignmentId && g.role === "tenant-administrator"),
  );
type Action = {
  exam: string;
  room: string;
  seat: string | null;
  incident: string | null;
  kind: string;
  owner: string | null;
  task: string | null;
  holder: string | null;
  at: string;
  attempt: string | null;
};
type Evidence = {
  exam: string;
  learner: string;
  name: string;
  mark: string | null;
  attempt: string | null;
  started: string | null;
  seen: string | null;
  submitting: number;
  prepared: string | null;
  expires: string | null;
  exception: string | null;
  transferred: string | null;
  paused: string | null;
  receipt: string | null;
  automatic: number;
  graded: number;
  returned: number;
  late: string | null;
};
const key = (...ids: string[]) => JSON.stringify(ids);
function localDay(time: string, zone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(time));
  return ["year", "month", "day"].map((k) => parts.find((p) => p.type === k)?.value).join("-");
}
// Use the same accepted submission and collection events as Offline delivery.
// One indexed query across all published seats, with no per-learner coordinator calls.
const evidence = `SELECT sc.assignment_id exam,j.key learner,l.display_name name,m.mark,a.id attempt,a.created_at started,
 s.seen_at seen,s.submitting,d.prepared,d.expires,h.action exception,
 (SELECT max(at) FROM exam_interventions WHERE attempt_id=a.id AND action='Transfer' AND outcome='Applied') transferred,
 (SELECT action FROM exam_interventions WHERE attempt_id=a.id AND action IN ('Pause','Resume') AND outcome='Applied' ORDER BY at DESC LIMIT 1) paused,
 coalesce(f.source_receipt_id,e.receipt_id) receipt,
 coalesce(f.source_event_type,e.event_type,'')='timing.auto-submit.requested' automatic,
 EXISTS(SELECT 1 FROM attempt_results WHERE attempt_id=a.id AND status='complete' AND source_receipt_id=f.source_receipt_id) graded,
 EXISTS(SELECT 1 FROM campus_returns WHERE attempt=a.id) returned,
 (SELECT max(server_timestamp) FROM attempt_evidence_events WHERE attempt_id=a.id AND outcome='late_preserved') late
 FROM exam_schedules sc JOIN json_each(sc.published,'$.seats') j
 LEFT JOIN harbor_learners l ON l.id=j.key AND l.tenant_id=?2
 LEFT JOIN attempt_entries a ON a.id=(SELECT id FROM attempt_entries WHERE assignment_id=sc.assignment_id AND actor_kind='student-learner' AND actor_id=j.key ORDER BY created_at DESC LIMIT 1)
 LEFT JOIN exam_attendance m ON m.assignment_id=sc.assignment_id AND m.learner_id=j.key
 LEFT JOIN exam_signals s ON s.attempt_id=a.id
 LEFT JOIN continuation_devices d ON d.attempt=a.id
 LEFT JOIN continuation_review h ON h.id=(SELECT id FROM continuation_review WHERE assignment=sc.assignment_id AND learner=j.key AND at>=a.created_at ORDER BY id DESC LIMIT 1)
 LEFT JOIN attempt_policy_overlays p ON p.attempt_id=a.id
 LEFT JOIN result_finalizations f ON f.id=(SELECT id FROM result_finalizations WHERE attempt_id=a.id AND (p.reopened_at IS NULL OR submitted_at>p.reopened_at) ORDER BY submitted_at DESC LIMIT 1)
 LEFT JOIN attempt_evidence_events e ON e.id=(SELECT id FROM attempt_evidence_events WHERE attempt_id=a.id AND event_type IN ('submit.requested','timing.auto-submit.requested') AND outcome='accepted' AND receipt_id IS NOT NULL AND (p.reopened_at IS NULL OR server_timestamp>p.reopened_at) ORDER BY server_timestamp DESC LIMIT 1)
 WHERE sc.assignment_id IN (SELECT value FROM json_each(?1))`;

function classify(
  row: Evidence,
  seat: StudentSitting,
  cases: DayCase[],
  actions: Action[],
  makeup: string | null,
  now: number,
  incident: boolean,
): DaySeat {
  const { learner, started, receipt, transferred } = row;
  const current = actions.filter((a) => a.attempt === row.attempt);
  const duty = actions.find((a) => a.kind === "Assign");
  const decision = current.find((a) => ["Deferred", "Voided", "Restore"].includes(a.kind));
  const state =
    decision?.kind === "Voided"
      ? "Voided"
      : receipt
        ? "Accepted"
        : started
          ? "Started"
          : decision?.kind === "Deferred"
            ? "Deferred"
            : row.mark === "Absent" || makeup
              ? "Absent"
              : "Expected";
  const closed = state !== "Started" && state !== "Expected";
  const seen = transferred && (!row.seen || row.seen <= transferred) ? null : row.seen;
  const report = current.find((a) => ["Lost", "Break", "Check contact"].includes(a.kind));
  const fresh = seen && now - Date.parse(seen) <= 45000;
  const contact: Contact = closed
    ? "Closed"
    : !started
      ? "No signal"
      : report?.kind === "Lost" && (!seen || seen <= report.at)
        ? "Lost"
        : report?.kind === "Break" || row.paused === "Pause"
          ? "Break"
          : transferred && !seen
            ? "Replacement"
            : fresh
              ? "Current"
              : row.prepared &&
                  row.expires &&
                  Date.parse(row.expires) > now &&
                  (!transferred || row.prepared > transferred)
                ? "Offline"
                : seen
                  ? "Stale"
                  : "No signal";
  const review =
    row.exception === "Disputed recovery" ||
    !!(row.automatic && row.prepared && row.exception !== "Resolved by review") ||
    !!(row.late && row.exception !== "Resolved by review");
  const finish =
    state === "Started" &&
    !!(
      (seen && row.submitting) ||
      row.exception === "Local finish reported" ||
      row.exception === "Device collected"
    );
  const flags: string[] = [];
  if (state === "Expected" && Date.parse(row.mark === "Late" ? seat.lastStart : seat.opens) <= now)
    flags.push("Start due");
  if (
    contact === "Lost" ||
    contact === "Stale" ||
    contact === "Replacement" ||
    (contact === "No signal" && started)
  )
    flags.push(contact);
  if (finish) flags.push("Finish pending");
  if (review) flags.push("Review");
  if (cases.length) flags.push("Support");
  if (incident) flags.push("Incident");
  return {
    learner,
    name: row.name ?? "Unknown seat",
    state,
    mark: row.mark,
    started,
    opens: seat.opens,
    contact,
    seen,
    finish,
    receipt,
    review,
    graded: !!receipt && !!row.graded,
    returned: !!receipt && !!row.returned,
    transferred: !!transferred,
    makeup,
    cases,
    flags,
    needs: !closed || review || cases.length > 0,
    owner: duty?.owner ?? null,
    task: duty?.task ?? null,
    holder:
      duty?.attempt === row.attempt && (!transferred || duty.at > transferred) ? duty.holder : null,
  };
}

export async function dayView(
  db: D1Database,
  staff: StaffPrincipal,
  requested: string,
): Promise<DayView> {
  if (!canCoordinate(staff)) reject("Exam coordination access required.", 403);
  const tenant = staff.tenantId,
    actor = staff.learnerId,
    admin = staff.grants.some((g) => g.role === "tenant-administrator" && !g.assignmentId);
  const delegated = staff.grants
    .filter((g) => g.delegation === "coordinator")
    .map((g) => g.assignmentId);
  const now = Date.now(),
    refreshed = new Date(now).toISOString();
  const query = async <T>(sql: string, ...params: string[]) =>
    (
      await db
        .prepare(sql)
        .bind(...params)
        .all<T>()
    ).results;
  const exams = await query<{
    exam: string;
    title: string;
    school: string | null;
    original: string | null;
    published: string;
  }>(
    `SELECT a.id exam,a.title,u.name school,s.original_id original,s.published FROM exam_schedules s JOIN assignments a ON a.id=s.assignment_id JOIN assessments x ON x.id=a.assessment_id
 LEFT JOIN institution_exams i ON i.assignment=a.id LEFT JOIN institution_units c ON c.id=i.course AND c.tenant=x.tenant_id LEFT JOIN institution_units u ON u.id=c.parent AND u.tenant=x.tenant_id
 WHERE x.tenant_id=?1 AND s.published IS NOT NULL AND (?2='all' OR a.id IN (SELECT value FROM json_each(?3))) ORDER BY a.id`,
    tenant,
    admin ? "all" : "scope",
    JSON.stringify(delegated),
  );
  const authorized = new Set(exams.map((e) => e.exam));
  const rooms: DayRoom[] = [],
    plans = new Map<string, Publication>(),
    makeups = new Map<string, string>();
  for (const e of exams) {
    const plan = JSON.parse(e.published) as Publication;
    plans.set(e.exam, plan);
    if (e.original)
      for (const person of Object.keys(plan.seats)) makeups.set(key(e.original, person), e.exam);
  }
  const day = requested || localDay(refreshed, plans.values().next().value?.plan.zone ?? "UTC");
  if (
    !/^\d{4}-\d\d-\d\d$/.test(day) ||
    !Number.isFinite(Date.parse(day)) ||
    new Date(day).toISOString().slice(0, 10) !== day
  )
    reject("Choose a calendar date.");
  const names = new Map<string, DayRoom>();
  for (const e of exams) {
    const plan = plans.get(e.exam)!;
    for (const room of plan.plan.rooms) {
      const seat = room.learners.map((l) => plan.seats[l]).find(Boolean);
      if (!seat || localDay(seat.opens, seat.zone) !== day) continue;
      const item: DayRoom = {
        exam: e.exam,
        title: e.title,
        school: e.school ?? "Institution",
        room: room.name,
        zone: seat.zone,
        opens: seat.opens,
        close: seat.close,
        original: e.original && authorized.has(e.original) ? e.original : null,
        seats: [],
        incidents: [],
        supervisors: [],
        operators: [],
      };
      rooms.push(item);
      names.set(key(e.exam, room.name), item);
    }
  }
  const ids = JSON.stringify([...new Set(rooms.map((r) => r.exam))]);
  const actors = await query<DayPerson & { exam: string | null; role: string }>(
    `WITH grants AS(
 SELECT learner_id actor,assignment_id exam,role FROM staff_grants WHERE tenant_id=?1 AND revoked_at IS NULL AND (expires_at IS NULL OR julianday(expires_at)>julianday('now')) AND role IN ('tenant-administrator','invigilator')
 UNION SELECT actor,assignment,role FROM institution_exam_roles WHERE tenant=?1 AND role IN ('coordinator','invigilator'))
 SELECT DISTINCT l.id,l.display_name name,g.exam,g.role FROM grants g JOIN harbor_learners l ON l.id=g.actor AND l.tenant_id=?1 WHERE g.exam IS NULL OR g.exam IN (SELECT value FROM json_each(?2)) ORDER BY name`,
    tenant,
    ids,
  );
  for (const r of rooms) {
    const leads = plans.get(r.exam)!.plan.rooms.find((room) => room.name === r.room)!.supervisors;
    r.supervisors = leads.map((id) => ({
      id,
      name:
        actors.find((a) => a.id === id && a.exam === r.exam && a.role === "invigilator")?.name ??
        "",
    }));
    const operators = new Map<string, DayPerson>();
    for (const a of actors)
      if (
        a.role === "tenant-administrator" ||
        (a.exam === r.exam && (a.role === "coordinator" || leads.includes(a.id)))
      )
        operators.set(a.id, { id: a.id, name: a.name });
    operators.set(actor, { id: actor, name: staff.displayName });
    r.operators = [...operators.values()];
  }
  const actions = await query<Action>(
    "SELECT exam,room,seat,incident,kind,owner,task,holder,at,attempt FROM day_actions WHERE exam IN (SELECT value FROM json_each(?)) AND tenant=? AND day=? ORDER BY id DESC",
    ids,
    tenant,
    day,
  );
  const incidents = await query<DayIncident & { exam: string }>(
    `SELECT id,assignment_id exam,room,learner_id learner,category,opened,owner,acknowledged,resolved FROM exam_incidents WHERE assignment_id IN (SELECT value FROM json_each(?))`,
    ids,
  );
  const notices = await query<DayNotice & { incident: string }>(
    `SELECT n.*,i.room FROM day_notices n JOIN exam_incidents i ON n.incident=i.id WHERE i.assignment_id IN (SELECT value FROM json_each(?)) ORDER BY n.id DESC`,
    ids,
  );
  const linked = await query<{ incident: string; ticket: string }>(
    "SELECT incident,ticket FROM day_links JOIN exam_incidents i ON i.id=incident WHERE assignment_id IN (SELECT value FROM json_each(?))",
    ids,
  );
  for (const i of incidents) {
    const r = names.get(key(i.exam, i.room));
    if (!r) continue;
    r.incidents.push({
      ...i,
      task: actions.find((a) => a.incident === i.id)?.task ?? null,
      tickets: linked.filter((l) => l.incident === i.id).map((l) => l.ticket),
      notices: notices.filter((n) => n.incident === i.id),
    });
  }
  const tickets = await query<DayCase & { exam: string; learner: string }>(
    `SELECT t.id,t.assignment exam,t.learner,coalesce(t.waiting,t.opened) waiting,
 (SELECT l.incident FROM day_links l JOIN exam_incidents i ON i.id=l.incident WHERE l.ticket=t.id AND i.resolved IS NULL LIMIT 1) incident,
 (?3='all' OR EXISTS(SELECT 1 FROM active_support g WHERE g.actor=?4 AND g.tenant=t.tenant AND g.scope=t.school)) desk
 FROM support_cases t WHERE t.tenant=?1 AND t.assignment IN (SELECT value FROM json_each(?2)) AND t.resolved IS NULL`,
    tenant,
    ids,
    admin ? "all" : "scope",
    actor,
  );
  for (const row of await query<Evidence>(evidence, ids, tenant)) {
    const seat = plans.get(row.exam)?.seats[row.learner];
    if (!seat) continue;
    const r = names.get(key(row.exam, seat.name));
    if (!r) continue;
    const cases = tickets
      .filter((t) => t.exam === row.exam && t.learner === row.learner)
      .map((t) => ({ id: t.id, waiting: t.waiting, incident: t.incident, desk: !!t.desk }));
    r.seats.push(
      classify(
        row,
        seat,
        cases,
        actions.filter((a) => a.exam === row.exam && a.seat === row.learner),
        makeups.get(key(row.exam, row.learner)) ?? null,
        now,
        r.incidents.some((i) => !i.resolved && i.learner === row.learner),
      ),
    );
  }
  const editions = await query<DayEdition & { exams: string }>(
    `SELECT d.id,d.kind,d.actor,d.at,d.exams,h.actor 'by',h.at accepted FROM day_editions d LEFT JOIN day_acceptances h ON h.edition=d.id WHERE d.tenant=? AND d.day=? ORDER BY d.id DESC`,
    tenant,
    day,
  );
  return {
    day,
    actor,
    admin,
    tenant,
    refreshed,
    rooms,
    editions: editions
      .filter((e) => (JSON.parse(e.exams) as string[]).every((id) => authorized.has(id)))
      .map(({ id, actor, at, kind, accepted, by }) => ({ id, actor, at, kind, accepted, by })),
  };
}
