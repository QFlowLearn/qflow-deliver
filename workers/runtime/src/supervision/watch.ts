import type { Session } from "../proctor/sessions";
import { pinned } from "../proctor/provider";
import type {
  Watch,
  LiveAttempt,
  WatchRow,
  Incident,
  Intervention,
} from "@harbor/attempt-protocol";
import type { Env } from "../env";
import { readinessRoster } from "../readiness/staff";
import type { InstructorContext } from "../routes/instructor/context";
import type { InstructorScopedAccess } from "../routes/instructor/scoped-access";
import { readAssignmentAttempts } from "../routes/instructor/services/roster-data";

export async function liveAttempt(env: Env, id: string) {
  const ns = env.ATTEMPT_COORDINATOR;
  const res = await ns
    .get(ns.idFromName(id))
    .fetch("https://harbor-attempt.local/supervision", { headers: { "x-harbor-attempt-id": id } });
  if (!res.ok) throw Error("Attempt unavailable");
  return res.json<LiveAttempt>();
}

export async function watch(
  c: InstructorContext,
  scope: InstructorScopedAccess,
  id: string,
): Promise<Watch> {
  const { db } = scope;
  const { rows: roster, restricted } = await readinessRoster(c, scope, id);
  const ids = new Set(roster.map((p) => p.id));
  const rooms = new Set(roster.map((p) => p.sitting));
  const attempts = await readAssignmentAttempts(db, id, [...ids]);
  const latest = new Map(attempts.reverse().map((a) => [a.learner_id, a]));
  const sessions = await db
    .prepare("SELECT * FROM proctor_sessions WHERE assignment=? AND tenant=? AND active=1")
    .bind(id, scope.tenantId)
    .all<Session>();
  const byLearner = new Map(sessions.results.map((s) => [s.learner, s]));
  const signals = await db
    .prepare("SELECT * FROM exam_signals WHERE attempt_id IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify([...latest.values()].map((a) => a.attempt_id)))
    .all<{ attempt_id: string; seen_at: string; pending: number; submitting: number }>();
  const late = await db
    .prepare(
      "SELECT attempt_id,MAX(server_timestamp) AS received FROM attempt_evidence_events WHERE attempt_id IN (SELECT value FROM json_each(?)) AND outcome='late_preserved' GROUP BY attempt_id",
    )
    .bind(JSON.stringify([...latest.values()].map((a) => a.attempt_id)))
    .all<{ attempt_id: string; received: string }>();
  const review = new Map(late.results.map((r) => [r.attempt_id, r.received]));
  const devices = new Map(signals.results.map((s) => [s.attempt_id, s]));
  const marks = await db
    .prepare("SELECT learner_id,mark FROM exam_attendance WHERE assignment_id=?")
    .bind(id)
    .all<{ learner_id: string; mark: string }>();
  const attendance = new Map(marks.results.map((m) => [m.learner_id, m.mark]));
  const cases = await db
    .prepare("SELECT * FROM exam_incidents WHERE assignment_id=? ORDER BY opened DESC")
    .bind(id)
    .all<Incident>();
  const incidents = cases.results.filter((i) =>
    i.learner_id ? ids.has(i.learner_id) : rooms.has(i.room),
  );
  const changes = await db
    .prepare("SELECT * FROM exam_interventions WHERE assignment_id=? ORDER BY at DESC")
    .bind(id)
    .all<Intervention>();
  const history = changes.results.filter((h) => ids.has(h.learner_id));
  const rows: WatchRow[] = [];
  // Keep simultaneous coordinator reads within the worker connection budget.
  for (let start = 0; start < roster.length; start += 6) {
    rows.push(
      ...(await Promise.all(
        roster.slice(start, start + 6).map(async (p): Promise<WatchRow> => {
          const entry = latest.get(p.id),
            attempt = entry?.attempt_id ?? null;
          const state = attempt ? await liveAttempt(c.env, attempt).catch(() => null) : null;
          const confirmed = state?.status === "submitted" && state.receipt;
          const active = state?.status === "active" || state?.status === "reopened";
          const observation = attempt ? devices.get(attempt) : null;
          const signal =
            state?.transferredAt && observation && observation.seen_at <= state.transferredAt
              ? null
              : observation;
          const stale = signal && Date.now() - Date.parse(signal.seen_at) > 45000;
          const flags: string[] = [];
          if (
            incidents.some(
              (i) => !i.resolved && (i.learner_id ? i.learner_id === p.id : i.room === p.sitting),
            )
          )
            flags.push("Open incident");
          if (!attempt && p.status === "Needs attention") flags.push("Device: " + p.issue);
          if (!attempt && p.help && p.status !== "Ready" && p.status !== "Alternative")
            flags.push("Device help");
          const received = attempt && review.get(attempt);
          if (
            received &&
            !incidents.some(
              (i) =>
                i.attempt_id === attempt &&
                i.category === "Submission" &&
                i.resolved &&
                i.resolved >= received,
            )
          )
            flags.push("Late work for review");
          if (!confirmed && attempt) {
            if (signal?.pending) flags.push("Updates pending");
            if (state?.transferredAt && !signal) flags.push("Awaiting replacement");
            if (!active) flags.push("Unconfirmed status");
            if (signal?.submitting) flags.push("Submission pending");
            if (stale) flags.push("Contact overdue");
            if (state?.paused) flags.push("Paused");
          }
          const row = byLearner.get(p.id);
          let proctor: WatchRow["proctor"];
          if (row) {
            let reviewer = false;
            try {
              reviewer = pinned(scope.env, scope.tenantId, row.binding).reviewers.includes(
                c.get("staffActor").actorId,
              );
            } catch {
              /* Evidence stays closed. */
            }
            proctor = {
              state: row.state,
              incident: row.incident,
              disposition: row.disposition,
              reviewer,
            };
            if (row.state !== "Finished" && row.state !== "Admitted") flags.push(row.state);
            if (row.state === "Finished" && active) flags.push("Proctor session ended early");
            if (row.incident && !row.disposition) flags.push("Proctor review");
          }
          const mark = attendance.get(p.id);
          return {
            proctor,
            id: p.id,
            name: p.name,
            room: p.sitting,
            attempt,
            started: entry?.created_at ?? null,
            mark: attempt && mark === "Absent" ? "Late" : (mark ?? null),
            live: state,
            seen: signal?.seen_at ?? null,
            pending: confirmed ? 0 : (signal?.pending ?? null),
            submitting: !confirmed && !!signal?.submitting,
            attendance: !attempt
              ? "Not started"
              : confirmed
                ? "Submitted"
                : active
                  ? "Active"
                  : "Unconfirmed",
            flags,
          };
        }),
      )),
    );
  }
  const notices = (
    await db
      .prepare(
        "SELECT n.id,n.message,n.sent,n.recipient,n.failed,n.acknowledged,i.room FROM day_notices n JOIN exam_incidents i ON n.incident=i.id WHERE i.assignment_id=? AND n.recipient=? AND n.failed=0 AND n.acknowledged IS NULL ORDER BY n.id DESC",
      )
      .bind(id, c.get("staffActor").actorId)
      .all<import("@harbor/attempt-protocol").DayNotice>()
  ).results.filter((n) => rooms.has(n.room));
  return { refreshed: new Date().toISOString(), rows, incidents, history, restricted, notices };
}
