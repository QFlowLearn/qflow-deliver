import {
  supportMetrics,
  type SupportDetail,
  type SupportEvent,
  type QueueCase,
} from "@harbor/attempt-protocol";
import type { Env } from "../env";
import { liveAttempt } from "../supervision/watch";
import { readCheck, summarize } from "../readiness/store";
import { placement } from "./intake";

export async function diagnose(
  env: Env,
  tenant: string,
  ticket: QueueCase,
): Promise<SupportDetail> {
  const db = env.HARBOR_DB;
  const { assignment, learner, id } = ticket;
  const events = (
    await db
      .prepare("SELECT at,actor,kind,detail FROM support_events WHERE ticket=? ORDER BY id")
      .bind(id)
      .all<SupportEvent>()
  ).results;
  const signals: SupportDetail["signals"] = [];
  const now = new Date().toISOString();
  const info = assignment ? await placement(db, tenant, assignment, learner) : null;
  const check = assignment ? await readCheck(db, assignment, learner) : null;
  const provider = await db
    .prepare(
      "SELECT state FROM proctor_sessions WHERE tenant=? AND assignment=? AND learner=? AND active=1",
    )
    .bind(tenant, assignment, learner)
    .first<string>("state");
  const entry = await db
    .prepare(`SELECT a.id,s.seen_at,s.pending,s.submitting,f.source_receipt_id,f.submitted_at
 FROM attempt_entries a LEFT JOIN exam_signals s ON s.attempt_id=a.id LEFT JOIN result_finalizations f ON f.attempt_id=a.id
 WHERE a.assignment_id=? AND a.actor_id=? AND a.actor_kind='student-learner' AND (?3 IS NULL OR a.id=?3) ORDER BY a.created_at DESC LIMIT 1`)
    .bind(assignment, learner, ticket.attempt)
    .first<{
      id: string;
      seen_at: string | null;
      pending: number;
      submitting: number;
      source_receipt_id: string | null;
      submitted_at: string | null;
    }>();
  const live = entry ? await liveAttempt(env, entry.id).catch(() => null) : null;
  const receipt = live?.receipt ?? entry?.source_receipt_id;
  const stale = !entry?.seen_at || Date.parse(now) - Date.parse(entry.seen_at) > 60000;
  const incidents = (
    await db
      .prepare(
        "SELECT id,category,opened,resolved FROM exam_incidents WHERE assignment_id=? AND room=? AND (learner_id IS NULL OR learner_id=?) ORDER BY opened DESC LIMIT 10",
      )
      .bind(assignment, ticket.room, learner)
      .all<{ id: string; category: string; opened: string; resolved: string | null }>()
  ).results;
  signals.push(
    { label: "Sitting", value: info?.status ?? "Unassigned", at: info?.seat?.opens },
    { label: "Attempt service", value: !entry ? "No attempt" : live ? "Available" : "Unavailable" },

    {
      label: "Placement",
      value: !info
        ? "Unknown"
        : !info.eligible
          ? "No enrollment"
          : info.room === "Unassigned"
            ? "No published seat"
            : "Enrolled · " + info.room,
    },
    {
      label: "Last device check",
      value: check ? summarize(check, check.configuration).status : "Not checked",
      at: check?.checked_at,
    },
    {
      label: "Last successful practice",
      value: check?.last_ready_at ? "Confirmed" : "Unavailable",
      at: check?.last_ready_at,
    },
    { label: "Provider", value: provider ?? "No signal" },
    {
      label: "Stage",
      value: receipt
        ? "Submitted"
        : live?.paused
          ? "Paused"
          : entry?.submitting
            ? "Submitting"
            : (live?.status ?? (entry ? "Unavailable" : "No attempt recorded")),
    },
    { label: "Last confirmed save", value: live?.saved ? "Saved" : "Unavailable", at: live?.saved },
    {
      label: "Connection",
      value: !entry?.seen_at
        ? "Unavailable"
        : stale
          ? "Stale"
          : entry.pending
            ? entry.pending + " pending"
            : "Connected",
      at: entry?.seen_at,
    },
    { label: "Submission receipt", value: receipt ?? "Unconfirmed", at: entry?.submitted_at },
    {
      label: "Room health",
      value:
        ticket.incident && !ticket.recovered
          ? "Incident open"
          : ticket.recovered
            ? "Recovery reported"
            : "No desk incident",
      at: ticket.recovered,
    },
    ...incidents.map((i) => ({
      label: "Supervision",
      value: i.category + " · " + i.id + (i.resolved ? " · resolved" : " · open"),
      at: i.opened,
    })),
  );
  const audit = (
    await db
      .prepare(
        "SELECT id,actor,action,at FROM exam_interventions WHERE assignment_id=? AND learner_id=? ORDER BY at DESC",
      )
      .bind(assignment, learner)
      .all<SupportDetail["audit"][number]>()
  ).results;
  const exports = (
    await db
      .prepare("SELECT actor,at FROM support_exports WHERE ticket=? ORDER BY id DESC")
      .bind(id)
      .all<SupportDetail["exports"][number]>()
  ).results;
  return { ticket, events, signals, audit, exports, metrics: supportMetrics(ticket, events, now) };
}
