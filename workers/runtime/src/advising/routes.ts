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
 WHERE s.tenant_id=? AND e.learner=? AND m.status='active' AND m.role IN ('learner','student') AND e.action='Release' ORDER BY e.id DESC`)
    .bind(tenant, actor)
    .all<Omit<Instructions, "plan"> & { plan: string | null }>();
  return {
    programs: programs.results,
    tasks: tasks.results.map((t) => ({ ...t, plan: t.plan ? JSON.parse(t.plan) : null })),
  };
}

function statusAfter(last: CaseEvent | undefined, reasons: Reason[]) {
  if (!last) return reasons.length ? "New" : "Monitoring";
  if (last.action === "Close") {
    const previous = new Set(last.evidence.map((r) => JSON.stringify(r)));
    return reasons.some((r) => !previous.has(JSON.stringify(r))) ? "New" : "Closed";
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
  const access = await home(db, tenant, actor);
  if (action === "home") return reply(access);
  const now = new Date().toISOString(),
    today = now.slice(0, 10);
  if (action === "complete") {
    const task = access.tasks.find((t) => t.id === body.id);
    if (!task || task.completed) deny();
    await db
      .prepare("INSERT INTO advising_completions(event,completed) VALUES(?,?)")
      .bind(task.id, now)
      .run();
    return reply(await home(db, tenant, actor));
  }
  const grant = access.programs.find((p) => p.id === program);
  if (!grant || typeof program !== "string") deny();
  const lead = grant.role === "lead";
  const { students, skills } = await timeline(db, tenant, program);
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
      const reasons = match(s, rule, skills, today);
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
    student.history.push(event);
  }
  for (const s of students.values()) {
    s.reasons = rules.flatMap((r) => match(s, r.rule, skills, today));
    s.status = statusAfter(s.history[0], s.reasons);
  }
  if (action === "export") {
    const rows = [...students.values()].filter(
      (s) => s.status !== "Monitoring" && s.status !== "Closed",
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
  const plan = student.plans.find((p) => p.id === body.plan);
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
