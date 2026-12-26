export const symptoms = [
  "Cannot start",
  "Device check",
  "Provider check-in",
  "Connection lost",
  "Replacement device",
  "Submission",
  "Other",
] as const;
export const urgencies = ["Timed interruption", "Blocked start", "Routine"] as const;
export const teams = [
  "Support",
  "Registrar",
  "Remote coordinator",
  "Site lead",
  "Assessment team",
] as const;
export interface SupportSettings {
  coverage: string;
  target: number;
  retention: number;
}
export interface SupportEvent {
  at: string;
  actor: string;
  kind: string;
  detail: string;
}
export interface StudentTicket {
  id: string;
  team: string;
  updated: string;
  resolved: string | null;
  messages: { at: string; kind: string; detail: string }[];
}
export interface SupportCase {
  id: string;
  school: string | null;
  assignment: string | null;
  room: string;
  learner: string;
  symptom: string;
  urgency: string;
  team: string;
  owner: string | null;
  opened: string;
  updated: string;
  waiting: string | null;
  resolved: string | null;
  handoff: string | null;
  incident: string | null;
  attempt: string | null;
}
export interface QueueCase extends SupportCase {
  name: string;
  exam: string;
  unit: string;
  recovered: string | null;
}
export interface SupportQueue {
  admin: boolean;
  actor: string;
  settings: SupportSettings;
  cases: QueueCase[];
  schools: { id: string; name: string }[];
  exams: { id: string; name: string; school: string }[];
  agents: { id: string; name: string; school: string | null }[];
}
export interface SupportDetail {
  ticket: QueueCase;
  events: SupportEvent[];
  signals: { label: string; value: string; at?: string | null }[];
  audit: { id: string; actor: string; action: string; at: string }[];
  exports: { at: string; actor: string }[];
  metrics: ReturnType<typeof supportMetrics>;
}
export function supportMetrics(ticket: SupportCase, events: SupportEvent[], now: string) {
  const start = Date.parse(ticket.opened);
  const explicit = events.some((e) => e.kind === "Blocked" || e.kind === "Unblocked");
  let blocked = 0,
    since = explicit || ticket.urgency === urgencies[2] ? null : start,
    transfer: number | null = null,
    delay = 0,
    reopened = 0;
  for (const e of events) {
    const at = Date.parse(e.at);
    if (e.kind === "Handoff") {
      if (transfer === null) transfer = at;
    }
    if (["Accepted", "Reply", "Resolved"].includes(e.kind) && transfer !== null) {
      delay += at - transfer;
      transfer = null;
    }
    if (e.kind === "Blocked" && since === null) since = at;
    if ((e.kind === "Resolved" || e.kind === "Unblocked") && since !== null) {
      blocked += at - since;
      since = null;
    }
    if (e.kind === "Reopened") {
      reopened++;
      if (!explicit && ticket.urgency !== urgencies[2]) since = at;
    }
  }
  const first = events.find((e) => e.kind === "Reply");
  return {
    first: first ? Date.parse(first.at) - start : null,
    resolution: ticket.resolved ? Date.parse(ticket.resolved) - start : null,
    blocked: blocked + (since === null ? 0 : Date.parse(now) - since),
    handoff: delay + (transfer === null ? 0 : Date.parse(now) - transfer),
    reopened,
  };
}
