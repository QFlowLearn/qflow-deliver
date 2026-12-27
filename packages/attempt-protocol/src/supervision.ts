export interface LiveAttempt {
  status: string;
  deadline: string | null;
  paused: string | null;
  transferredAt?: string;
  lastSaveReceiptId?: string;
  saved: string | null;
  receipt: string | null;
  revision: number;
}
export type Attendance = "Active" | "Submitted" | "Not started" | "Unconfirmed";
export interface WatchRow {
  proctor?: {
    state: string;
    incident: string | null;
    disposition: string | null;
    reviewer: boolean;
  };
  id: string;
  name: string;
  room: string;
  attempt: string | null;
  started: string | null;
  attendance: Attendance;
  mark: string | null;
  live: LiveAttempt | null;
  seen: string | null;
  pending: number | null;
  submitting: boolean;
  flags: string[];
}
export interface Incident {
  id: string;
  room: string;
  learner_id: string | null;
  attempt_id: string | null;
  category: string;
  reporter: string;
  opened: string;
  owner: string | null;
  acknowledged: string | null;
  resolved: string | null;
  resolution: string | null;
  notes: string;
}
export interface Intervention {
  learner_id: string;
  attempt_id: string | null;
  actor: string;
  at: string;
  action: string;
  reason: string;
  previous: string | null;
  deadline: string | null;
  outcome: string;
}
export interface Watch {
  notices?: import("./exam-day").DayNotice[];
  refreshed: string;
  rows: WatchRow[];
  incidents: Incident[];
  history: Intervention[];
  restricted: boolean;
}
export interface HelpState {
  contactAt?: string;
  ticket?: import("./support").StudentTicket;
  continuity?: string;
  help: "Sent" | "Acknowledged" | "Resolved" | null;
  paused: string | null;
  revision: number;
}
export const operations = ["Extend", "Announce", "Pause", "Resume", "Transfer"] as const;
export type Operation = (typeof operations)[number];
export interface Proposal {
  action: Operation;
  room: string;
  learner: string;
  reason: string;
  minutes: number;
  message: string;
  code: string;
}
export interface Target {
  id: string;
  name: string;
  attempt: string | null;
  previous: string | null;
  deadline: string | null;
  excluded: string | null;
}
export interface Preview {
  id: string;
  proposal: Proposal;
  targets: Target[];
}
export interface AuditEntry {
  at: string;
  kind: string;
}
export function totals(rows: WatchRow[]) {
  const count = (status: Attendance) => rows.filter((r) => r.attendance === status).length;
  return {
    active: count("Active"),
    submitted: count("Submitted"),
    waiting: count("Not started"),
    unknown: count("Unconfirmed"),
    attention: rows.filter((r) => r.flags.length).length,
  };
}
export function planTargets(rows: WatchRow[], proposal: Proposal, now: number): Target[] {
  return rows
    .filter(
      (r) =>
        (!proposal.room || proposal.room === r.room) &&
        (!proposal.learner || proposal.learner === r.id),
    )
    .map((r) => {
      const previous = r.live?.deadline ?? null;
      const paused = r.live?.paused;
      const action = proposal.action;
      const excluded =
        r.attendance !== "Active"
          ? r.attendance
          : r.live?.status === "reopened" && (action === "Extend" || action === "Pause")
            ? "Reopened attempt"
            : paused && action !== "Resume"
              ? "Paused"
              : !paused && action === "Resume"
                ? "Not paused"
                : action === "Extend" && !previous
                  ? "Untimed"
                  : null;
      const extra =
        action === "Extend"
          ? proposal.minutes * 60000
          : action === "Resume" && paused
            ? Math.ceil((now - Date.parse(paused)) / 1000) * 1000
            : 0;
      const deadline =
        !excluded && action === "Pause"
          ? null
          : previous
            ? new Date(Date.parse(previous) + (excluded ? 0 : extra)).toISOString()
            : null;
      return { id: r.id, name: r.name, attempt: r.attempt, previous, deadline, excluded };
    });
}
