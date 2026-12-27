import {
  advisingActions,
  describeRule,
  type CaseEvent,
  type Rule,
  type Person,
  type Queue,
  type Instructions,
  type AdvisingHome,
  type Reason,
} from "@harbor/attempt-protocol";
import { requireHarborSessionContext } from "../routes/auth/session";
import { readJsonObject } from "../routes/route-request-utils";
import { LaunchRequestError } from "../launch/create-preview-attempt";
import type { AppContext } from "../routes/hono-utils";
import { buildCsv } from "../reports/csv";
import { timeline } from "./timeline";
import { match, parseRule } from "./rules";

import { legacyMatches, released, studentDetail } from "./released";
function deny(): never {
  throw new LaunchRequestError(403, "Advising access required.");
}
function invalid(message: string): never {
  throw new LaunchRequestError(400, message);
}
function reply(data: unknown) {
  return Response.json(data, { headers: { "Cache-Control": "private, no-store" } });
}
async function home(db: D1Database, tenant: string, actor: string): Promise<AdvisingHome> {
  const programs = await db
    .prepare(
      "SELECT s.id,s.title name,a.role FROM effective_advising_staff a JOIN sections s ON s.id=a.program WHERE s.tenant_id=? AND a.actor=? ORDER BY s.title",
    )
    .bind(tenant, actor)
    .all<AdvisingHome["programs"][number]>();
  const tasks = await db
    .prepare(`SELECT e.id,e.instructions,e.due,e.plan,c.completed FROM advising_events e
 JOIN sections s ON s.id=e.program JOIN section_memberships m ON m.section_id=s.id AND m.learner_id=e.learner
 LEFT JOIN advising_completions c ON c.event=e.id
 WHERE s.tenant_id=? AND e.learner=? AND m.status='active' AND m.role IN ('learner','student') AND e.action='Release'
 AND NOT EXISTS(SELECT 1 FROM advising_plan_links l WHERE l.program=e.program AND l.learner=e.learner AND l.plan=json_extract(e.plan,'$.id'))
 ORDER BY e.id DESC`)
    .bind(tenant, actor)
    .all<Omit<Instructions, "plan"> & { plan: string | null }>();
  return {
    programs: programs.results,
    followUp: (await released(db, tenant, { learner: actor }, new Date().toISOString())).map(
      (t) => t.summary,
    ),
    tasks: tasks.results.map((t) => ({ ...t, plan: t.plan ? JSON.parse(t.plan) : null })),
  };
}

function statusAfter(last: CaseEvent | undefined, reasons: Reason[]) {
  if (!last) return reasons.length ? "New" : "Monitoring";
  if (last.action === "Close") {
    // Reading instructions never reopens a case. Only the originating evidence does.
    const key = (r: Reason) =>
      JSON.stringify(
        r.plan?.exam ? [r.rule, r.plan.id, r.plan.due, r.plan.exam.changes.at(-1)] : r,
      );
    const previous = new Set(last.evidence.map(key));
    return reasons.some((r) => !previous.has(key(r))) ? "New" : "Closed";
  }
  return last.action === "Refer"
    ? "Referred"
    : last.action === "Acknowledge"
      ? "Acknowledged"
      : "Follow-up";
}
async function history(db: D1Database, program: string) {
  const { results } = await db
    .prepare(`SELECT e.*,c.completed FROM advising_events e LEFT JOIN advising_completions c ON c.event=e.id
 WHERE program=? ORDER BY e.id DESC`)
    .bind(program)
    .all<
      Omit<CaseEvent, "plan" | "evidence"> & {
        learner: string;
        plan: string | null;
        evidence: string;
      }
    >();
  return results.map((r) => ({
    ...r,
    plan: r.plan ? JSON.parse(r.plan) : null,
    evidence: JSON.parse(r.evidence) as Reason[],
  }));
}
export async function advising(c: AppContext) {
  const {
    learner: { id: actor, tenantId: tenant },
  } = await requireHarborSessionContext(c.req.raw, c.env);
  const db = c.env.HARBOR_DB;
  const body = await readJsonObject(c.req.raw);
  const { action, program } = body;
  const now = new Date().toISOString();
  if (action === "home") return reply(await home(db, tenant, actor));
  if (action === "detail" || action === "acknowledgeTask" || action === "print") {
    if (typeof body.id !== "number" || !Number.isSafeInteger(body.id)) deny();
    const assignment = await db
      .prepare("SELECT assignment_id FROM follow_up_events WHERE id=? AND learner_id=?")
      .bind(body.id, actor)
      .first<string>("assignment_id");
    if (!assignment) deny();
    const tasks = await released(db, tenant, { learner: actor }, now, assignment);
    const task = tasks.find((t) => t.id === body.id);
    if (!task) deny();
    if (action === "acknowledgeTask") {
      if (task.message !== body.message || task.summary.group !== "Open") deny();
      await db
        .prepare(
          "INSERT INTO follow_up_acknowledgements(event,acknowledged) VALUES(?,?) ON CONFLICT(event) DO NOTHING",
        )
        .bind(task.message, now)
        .run();
      task.acknowledged ??= now;
    }
    return reply(studentDetail(task));
  }
  if (action === "complete") {
    const task = (await home(db, tenant, actor)).tasks.find((t) => t.id === body.id);
    if (!task || task.completed) deny();
    await db
      .prepare("INSERT INTO advising_completions(event,completed) VALUES(?,?)")
      .bind(task.id, now)
      .run();
    return reply(await home(db, tenant, actor));
  }
  if (typeof program !== "string") deny();
  const grant = await db
    .prepare(
      "SELECT a.role FROM effective_advising_staff a JOIN sections s ON s.id=a.program WHERE a.actor=? AND a.program=? AND s.tenant_id=?",
    )
    .bind(actor, program, tenant)
    .first<{ role: string }>();
  if (!grant) deny();
  const lead = grant.role === "lead";
  const { students, skills, tasks } = await timeline(db, tenant, program, now);
  if (action === "linkPlan") {
    if (!lead || typeof body.learner !== "string" || typeof body.plan !== "string") deny();
    const student = students.get(body.learner);
    const target = tasks.find((t) => t.learner === body.learner && "exam:" + t.id === body.target);
    if (!student || !target) deny();
    const original = student.plans.find((p) => !p.exam && p.id === body.plan);
    if (!original) {
      const existing = await db
        .prepare(
          "SELECT first_event FROM advising_plan_links WHERE program=? AND learner=? AND plan=?",
        )
        .bind(program, student.id, body.plan)
        .first<number>("first_event");
      if (existing !== target.id) deny();
    } else
      await db
        .prepare(
          "INSERT INTO advising_plan_links(program,learner,plan,first_event,actor,linked) VALUES(?,?,?,?,?,?)",
        )
        .bind(program, student.id, original.id, target.id, actor, now)
        .run();
    return reply({ ok: true });
  }
  if (action === "source") {
    if (typeof body.learner !== "string") deny();
    const student = students.get(body.learner);
    const point = student?.timeline.find((p) => p.result && p.result === body.result);
    if (!point) deny();
    const scores = await db
      .prepare(
        "SELECT item_position position,score earned,max_score possible FROM attempt_result_items WHERE attempt_result_id=? ORDER BY item_position,item_id",
      )
      .bind(point.result!)
      .all();
    return reply({ ...point, scores: scores.results });
  }
  const staff = (
    await db
      .prepare(
        "SELECT l.id,l.display_name name FROM effective_advising_staff a JOIN harbor_learners l ON l.id=a.actor WHERE a.program=? AND l.tenant_id=? ORDER BY name,l.id",
      )
      .bind(program, tenant)
      .all<Person>()
  ).results;
  const enabled = (
    await db
      .prepare(
        "SELECT id,definition FROM advising_rules WHERE program=? AND retired IS NULL ORDER BY created,id",
      )
      .bind(program)
      .all<{ id: string; definition: string }>()
  ).results;
  if (action === "retire") {
    if (!lead || typeof body.id !== "string" || !enabled.some((r) => r.id === body.id)) deny();
    await db
      .prepare("UPDATE advising_rules SET retired=? WHERE id=? AND program=?")
      .bind(now, body.id, program)
      .run();
    return reply({ ok: true });
  }
  if (action === "preview" || action === "enable") {
    if (!lead) deny();
    const rule = parseRule(body.rule, skills);
    const matches = [...students.values()].flatMap((s) => {
      const reasons = match(s, rule, skills, now);
      return reasons.length ? [{ id: s.id, name: s.name, reasons }] : [];
    });
    if (action === "preview") return reply(matches);
    const definition = JSON.stringify(rule);
    if (enabled.some((r) => r.definition === definition)) invalid("This rule is already enabled.");
    await db
      .prepare("INSERT INTO advising_rules(id,program,definition,actor,created) VALUES(?,?,?,?,?)")
      .bind(crypto.randomUUID(), program, definition, actor, now)
      .run();
    return reply({ ok: true });
  }
  const rules = enabled.map((r) => {
    const rule = JSON.parse(r.definition) as Rule;
    return {
      id: r.id,
      rule,
      description: describeRule(rule, skills.get(rule.competency) ?? rule.competency),
    };
  });
  for (const event of await history(db, program)) {
    const student = students.get(event.learner);
    if (!student) continue;
    // Preserve the audit record in storage but do not return scores from a withdrawn course.
    const visible = new Set(student.timeline.map((p) => p.assignment));
    for (const reason of event.evidence)
      reason.evidence = reason.evidence.filter((p) => visible.has(p.assignment));
    const allowed = (plan: CaseEvent["plan"] | undefined) =>
      !plan?.exam || student.plans.some((p) => p.exam && p.id === plan.id);
    event.evidence = event.evidence.filter((r) => allowed(r.plan));
    if (!allowed(event.plan)) event.plan = null;
    student.history.push(event);
  }
  for (const s of students.values()) {
    s.reasons = rules.flatMap((r) => match(s, r.rule, skills, now));
    s.status = statusAfter(s.history[0], s.reasons);
    // A paused check or extended deadline can remove a flag while the task is still live.
    const priorTasks =
      s.history[0]?.evidence.flatMap((r) => (r.plan?.exam ? [r.plan.id] : [])) ?? [];
    if (
      !s.reasons.length &&
      s.status !== "Closed" &&
      priorTasks.length &&
      priorTasks.every((id) => s.plans.some((p) => p.id === id && p.exam?.group === "Past"))
    )
      s.status = "Resolved";
  }
  if (action === "export") {
    const rows = [...students.values()].filter(
      (s) => !["Monitoring", "Closed", "Resolved"].includes(s.status),
    );
    return reply({
      csv: buildCsv([
        [
          "student_id",
          "student",
          "status",
          "owner_id",
          "due",
          "last_action",
          "recorded_at",
          "current_reasons",
        ],
        ...rows.map((s) => {
          const last = s.history[0];
          return [
            s.id,
            s.name,
            s.status,
            last?.owner,
            last?.due,
            last?.action,
            last?.created,
            s.reasons.map((r) => r.description).join(" | "),
          ];
        }),
      ]),
    });
  }
  if (action === "queue")
    return reply({
      students: [...students.values()],
      legacy: lead ? legacyMatches(students, tasks) : undefined,
      rules,
      staff,
      skills: [...skills].map(([id, name]) => ({ id, name })),
    } satisfies Queue);
  if (typeof body.learner !== "string") deny();
  const student = students.get(body.learner);
  if (!student) deny();
  const kind = advisingActions.find((a) => a === action);
  if (!kind) invalid("Select an advising action.");
  const { owner, due, note, instructions } = body;
  if (!staff.some((p) => p.id === owner)) deny();
  if (
    typeof due !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(due) ||
    !Number.isFinite(Date.parse(due)) ||
    !new Date(due).toISOString().startsWith(due)
  )
    invalid("Choose a due date.");
  if (
    typeof note !== "string" ||
    note.length > 4000 ||
    ((kind === "Close" || kind === "Refer") && !note.trim())
  )
    invalid("Record the referral or closure outcome.");
  const plan = student.plans.find((p) => !p.exam && p.id === body.plan);
  if (body.plan && (!plan || plan.verified)) deny();
  if (kind === "Release") {
    if (typeof instructions !== "string" || !instructions.trim() || instructions.length > 4000)
      invalid("Enter student instructions.");
    if (plan && student.history.some((e) => e.action === "Release" && e.plan?.id === plan.id))
      invalid("This plan has already been shared.");
  }
  await db
    .prepare(
      "INSERT INTO advising_events(program,learner,actor,created,action,owner,due,note,instructions,plan,evidence) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    )
    .bind(
      program,
      student.id,
      actor,
      now,
      kind,
      owner,
      due,
      note.trim(),
      kind === "Release" ? instructions : null,
      plan ? JSON.stringify(plan) : null,
      JSON.stringify(student.reasons),
    )
    .run();
  return reply({ ok: true });
}
