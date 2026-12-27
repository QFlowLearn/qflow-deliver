import { intake } from "../integrity/cases";
import {
  operations,
  planTargets,
  type Proposal,
  type Preview,
  type Intervention,
  type Watch,
  type AuditEntry,
  type AttemptPolicyActorIdentity,
} from "@harbor/attempt-protocol";
import { LaunchRequestError } from "../launch/create-preview-attempt";
import { withAssignment, type InstructorContext } from "../routes/instructor/context";
import { applyOperatorActionToAttempt } from "../routes/operator-actions";
import { readJsonObject } from "../routes/route-request-utils";
import { watch } from "./watch";
import { pinned, form } from "../proctor/provider";
import { refresh, type Session } from "../proctor/sessions";
import type { Env } from "../env";

function invalid(message: string): never {
  throw new LaunchRequestError(400, message);
}
function denied(): never {
  throw new LaunchRequestError(403, "Select a student or sitting within your assignment.");
}
function field(value: unknown, required = false) {
  const result = typeof value === "string" ? value.trim() : "";
  if (result.length > 500 || (required && !result))
    invalid("Enter a value of up to 500 characters.");
  return result;
}
function selection(data: Watch, room: string, learner: string) {
  const row = data.rows.find((r) => r.id === learner);
  if (learner && (!row || (room && room !== row.room))) denied();
  if (room && !data.rows.some((r) => r.room === room)) denied();
  if (data.restricted && !room && !row) denied();
  return row;
}
function proposal(body: Record<string, unknown>, data: Watch): Proposal {
  const action = operations.find((a) => a === body.action) ?? invalid("Unknown action");
  const room = field(body.room),
    learner = field(body.learner);
  selection(data, room, learner);
  const minutes = action === "Extend" ? Number(body.minutes) : 0;
  if (action === "Extend" && (!Number.isInteger(minutes) || minutes < 1 || minutes > 180))
    invalid("Enter 1 to 180 whole minutes.");
  if (action === "Transfer" && body.identityVerified !== "verified")
    invalid("Verify the student’s identity first.");
  if (action === "Transfer" && !learner) invalid("Select one learner for transfer.");
  return {
    room,
    learner,
    action,
    minutes,
    reason: (action === "Transfer" ? "Identity verified · " : "") + field(body.reason, true),
    message: action === "Announce" ? field(body.message, true) : "",
    code: action === "Transfer" ? field(body.code, true) : "",
  };
}

async function apply(
  env: Env,
  assignment: string,
  actor: AttemptPolicyActorIdentity,
  preview: Preview,
  data: Watch,
) {
  const p = preview.proposal;
  selection(data, p.room, p.learner);
  const fresh = new Map(planTargets(data.rows, p, Date.now()).map((r) => [r.id, r]));
  const outcomes: Intervention[] = [];
  for (const target of preview.targets) {
    const current = fresh.get(target.id);
    if (!current) denied();
  }
  for (const target of preview.targets) {
    const current = fresh.get(target.id)!;
    const attemptId = target.attempt;
    const at = new Date().toISOString();
    const change: Intervention = {
      learner_id: target.id,
      attempt_id: attemptId,
      action: p.action,
      actor: actor.actorId,
      reason: p.reason,
      at,
      previous: target.previous,
      deadline: current.previous,
      outcome:
        target.excluded || current.excluded
          ? "Excluded: " + (target.excluded ?? current.excluded)
          : "Changed since preview",
    };
    if (
      attemptId &&
      !target.excluded &&
      !current.excluded &&
      current.attempt === attemptId &&
      current.previous === target.previous
    ) {
      const base = { actionId: preview.id, actor, reason: p.reason, effectiveAt: at };
      try {
        const result = await applyOperatorActionToAttempt({
          env,
          attemptId,
          action:
            p.action === "Extend"
              ? { ...base, type: "extend-time", additionalTimeSeconds: p.minutes * 60 }
              : p.action === "Announce"
                ? {
                    ...base,
                    type: "post-operator-message",
                    message: {
                      title: "Exam announcement",
                      level: "info",
                      body: p.message,
                      effectiveUntil: null,
                    },
                  }
                : p.action === "Transfer"
                  ? { ...base, type: "transfer-workstation", clientSessionId: p.code }
                  : { ...base, type: p.action === "Pause" ? "pause-exam" : "resume-exam" },
        });
        change.deadline = p.action === "Pause" ? null : (result.timing.softCloseAt ?? null);
        change.outcome = "Applied";
      } catch {
        change.outcome = "Not confirmed — check timeline";
      }
    }
    outcomes.push(change);
  }
  for (let i = 0; i < outcomes.length; i += 40) {
    await env.HARBOR_DB.batch(
      outcomes
        .slice(i, i + 40)
        .map((item) =>
          env.HARBOR_DB.prepare(
            "INSERT INTO exam_interventions(id,assignment_id,learner_id,attempt_id,actor,at,action,reason,previous,deadline,outcome) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
          ).bind(
            crypto.randomUUID(),
            assignment,
            item.learner_id,
            item.attempt_id,
            item.actor,
            item.at,
            item.action,
            item.reason,
            item.previous,
            item.deadline,
            item.outcome,
          ),
        ),
    );
  }
  return outcomes;
}

export function supervise(c: InstructorContext) {
  return withAssignment(c, async (scope, id) => {
    const db = scope.db,
      staff = c.get("staffActor");
    const actor: AttemptPolicyActorIdentity = {
      ...staff,
      role: staff.role === "qflow" ? "operator" : staff.role,
    };
    const data = await watch(c, scope, id);
    const json = (value: unknown) =>
      Response.json(value, { headers: { "cache-control": "no-store" } });
    if (c.req.method === "GET") return json(data);
    const b = await readJsonObject(c.req.raw);
    const now = new Date().toISOString();
    if (b.kind === "notice") {
      if (!data.notices?.some((n) => n.id === b.id)) denied();
      await db
        .prepare("UPDATE day_notices SET acknowledged=? WHERE id=? AND recipient=?")
        .bind(now, Number(b.id), actor.actorId)
        .run();
      return json({ saved: true });
    }
    if (b.kind === "refer") {
      const incident = data.incidents.find((i) => i.id === b.id);
      if (!incident) denied();
      await intake(
        db,
        scope.tenantId,
        id,
        staff.actorId,
        "Incident",
        incident.id,
        b.reason,
        null,
        null,
        true,
      );
      return json({ referred: true });
    }
    if (b.kind === "evidence" || b.kind === "disposition" || b.kind === "refreshProctor") {
      const learner = field(b.learner, true);
      const selected = selection(data, field(b.room), learner);
      const row = await db
        .prepare(
          "SELECT * FROM proctor_sessions WHERE assignment=? AND tenant=? AND learner=? AND active=1",
        )
        .bind(id, scope.tenantId, learner)
        .first<Session>();
      if (!row || !selected?.proctor) denied();
      if (b.kind === "refreshProctor")
        return json({ state: await refresh(scope.env, row, !!selected.live?.receipt) });
      if (!selected.proctor.reviewer || !row.incident || b.incident !== row.incident) denied();
      if (b.kind === "evidence")
        return json(await form(pinned(scope.env, scope.tenantId, row.binding), row.id));
      const resolution = field(b.resolution, true);
      if (!["Cleared", "Referred", "Inconclusive"].includes(resolution) || row.disposition)
        invalid("Select a disposition for an open review.");
      await db.batch([
        db
          .prepare("UPDATE proctor_sessions SET disposition=?,reviewer=?,reviewed=? WHERE id=?")
          .bind(resolution, actor.actorId, now, row.id),
        db
          .prepare(
            "INSERT INTO exam_interventions(id,assignment_id,learner_id,attempt_id,actor,at,action,reason,outcome) VALUES(?,?,?,?,?,?,?,?,?)",
          )
          .bind(
            crypto.randomUUID(),
            id,
            learner,
            row.attempt,
            actor.actorId,
            now,
            "Proctor review",
            row.incident,
            resolution,
          ),
      ]);
      return json({ recorded: true });
    }
    if (b.kind === "preview") {
      const p = proposal(b, data);
      await db
        .prepare("DELETE FROM exam_previews WHERE assignment_id=? AND created<?")
        .bind(id, new Date(Date.now() - 300000).toISOString())
        .run();
      const plan: Preview = {
        id: crypto.randomUUID(),
        proposal: p,
        targets: planTargets(data.rows, p, Date.now()),
      };
      await db
        .prepare("INSERT INTO exam_previews VALUES(?,?,?,?,?)")
        .bind(plan.id, id, actor.actorId, now, JSON.stringify(plan))
        .run();
      return json(plan);
    }
    if (b.kind === "apply") {
      if (b.authorized !== true) denied();
      const record = await db
        .prepare(
          "DELETE FROM exam_previews WHERE id=? AND assignment_id=? AND actor=? RETURNING plan,created",
        )
        .bind(field(b.id, true), id, actor.actorId)
        .first<{ plan: string; created: string }>();
      if (!record) denied();
      if (Date.now() - Date.parse(record.created) > 300000)
        invalid("Preview again before authorizing.");
      return json(await apply(scope.env, id, actor, JSON.parse(record.plan) as Preview, data));
    }
    if (b.kind === "acknowledge" || b.kind === "resolve") {
      const item = data.incidents.find((i) => i.id === b.id);
      if (!item || item.resolved) denied();
      const resolving = b.kind === "resolve";
      const note = field(b.notes);
      await db
        .prepare(
          "UPDATE exam_incidents SET owner=COALESCE(owner,?),acknowledged=COALESCE(acknowledged,?),resolved=?,resolution=?,notes=? WHERE id=? AND assignment_id=?",
        )
        .bind(
          actor.actorId,
          now,
          resolving ? now : null,
          resolving ? field(b.resolution, true) : null,
          note ? item.notes + "\n" + now + " " + actor.actorId + " " + note : item.notes,
          item.id,
          id,
        )
        .run();
      return json({ ok: true });
    }
    const room = field(b.room),
      learner = field(b.learner);
    const row = selection(data, room, learner);
    if (b.kind === "open") {
      const category = ["Connection", "Device", "Room disruption", "Submission", "Other"].find(
        (k) => k === b.category,
      );
      if (!category || (!row && !room)) invalid("Specify an incident category and scope.");
      await db
        .prepare(
          "INSERT INTO exam_incidents(id,assignment_id,room,learner_id,attempt_id,category,reporter,opened,notes) VALUES(?,?,?,?,?,?,?,?,?)",
        )
        .bind(
          crypto.randomUUID(),
          id,
          row?.room ?? room,
          learner || null,
          row?.attempt ?? null,
          category,
          actor.actorId,
          now,
          field(b.notes, true),
        )
        .run();
    } else if (b.kind === "attendance" && row) {
      const mark = ["Present", "Late", "Absent"].find((m) => m === b.mark);
      if (!mark || (mark === "Absent" && row.attempt))
        invalid("Only students without a start can be marked absent.");
      await db
        .prepare("INSERT OR REPLACE INTO exam_attendance VALUES(?,?,?,?,?)")
        .bind(id, row.id, mark, actor.actorId, now)
        .run();
    } else if (b.kind === "timeline" && row?.attempt) {
      // Only operational timestamps and event types. Raw evidence can contain answers.
      const result = await db
        .prepare(
          `SELECT created_at AS at,event_type AS kind FROM attempt_timeline_events WHERE attempt_id=? UNION ALL SELECT server_timestamp AS at,event_type AS kind FROM attempt_evidence_events WHERE attempt_id=? ORDER BY at DESC`,
        )
        .bind(row.attempt, row.attempt)
        .all<AuditEntry>();
      return json(result.results);
    } else invalid("Unknown operation.");
    return json({ ok: true });
  });
}
