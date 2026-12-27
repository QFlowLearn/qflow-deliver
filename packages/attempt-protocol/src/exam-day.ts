export const dayUpdates = [
  "Check sign-in and report remaining delays",
  "Send a technician to the room",
  "Keep devices until receipts are confirmed",
  "Service restored · verify each case separately",
] as const;
export const dayTasks = [
  "Check attendance",
  "Restore contact",
  "Review individual cases",
  "Collect device",
  "Verify server receipt",
  "Confirm makeup",
  "Check decision with registrar",
  "Monitor room",
] as const;
export type DayState = "Expected" | "Started" | "Accepted" | "Absent" | "Deferred" | "Voided";
export type Contact =
  | "No signal"
  | "Current"
  | "Stale"
  | "Lost"
  | "Offline"
  | "Break"
  | "Replacement"
  | "Closed";
export type DayPerson = { id: string; name: string };
export type DayCase = { id: string; waiting: string; incident: string | null; desk: boolean };
export type DayDuty = { owner: string | null; task: string | null; holder: string | null };
export type DaySeat = DayDuty & {
  learner: string;
  name: string;
  state: DayState;
  mark: string | null;
  started: string | null;
  opens: string;
  contact: Contact;
  seen: string | null;
  finish: boolean;
  receipt: string | null;
  review: boolean;
  transferred: boolean;
  graded: boolean;
  returned: boolean;
  makeup: string | null;
  cases: DayCase[];
  flags: string[];
  needs: boolean;
};
export type DayNotice = {
  id: number;
  room: string;
  message: string;
  sent: string;
  recipient: string;
  failed: number;
  acknowledged: string | null;
};
export type DayIncident = {
  id: string;
  room: string;
  category: string;
  opened: string;
  acknowledged: string | null;
  owner: string | null;
  task: string | null;
  resolved: string | null;
  learner: string | null;
  tickets: string[];
  notices: DayNotice[];
};
export type DayRoom = {
  exam: string;
  title: string;
  room: string;
  school: string;
  zone: string;
  opens: string;
  close: string | null;
  original: string | null;
  seats: DaySeat[];
  incidents: DayIncident[];
  operators: DayPerson[];
  supervisors: DayPerson[];
};
export type DayEdition = {
  id: number;
  actor: string;
  kind: string;
  at: string;
  accepted: string | null;
  by: string | null;
};
export type DayView = {
  day: string;
  actor: string;
  tenant: string;
  admin: boolean;
  refreshed: string;
  rooms: DayRoom[];
  editions: DayEdition[];
};
export function dayTotals(seats: DaySeat[]) {
  const count = (fn: (s: DaySeat) => boolean) => seats.filter(fn).length;
  const cases = seats.flatMap((s) => s.cases);
  return {
    expected: seats.length,
    people: new Set(seats.map((s) => s.learner)).size,
    started: count((s) => !!s.started),
    waiting: count((s) => s.flags.includes("Start due")),
    interrupted: count((s) => s.contact === "Lost" || s.contact === "Stale"),
    finishes: count((s) => s.finish),
    cases: cases.length,
    oldest: cases.map((t) => t.waiting).sort()[0],
    attention: count((s) => s.flags.length > 0),
    accepted: count((s) => s.state === "Accepted"),
    absent: count((s) => s.state === "Absent"),
    deferred: count((s) => s.state === "Deferred"),
    voided: count((s) => s.state === "Voided"),
    unresolved: count((s) => s.state === "Expected" || s.state === "Started"),
    outstanding: count((s) => s.needs),
  };
}
export function dayReport(view: DayView, handoff: boolean) {
  return {
    day: view.day,
    asOf: view.refreshed,
    totals: dayTotals(view.rooms.flatMap((r) => r.seats)),
    rooms: view.rooms.map((r) => ({
      exam: r.exam,
      room: r.room,
      school: r.school,
      zone: r.zone,
      opens: r.opens,
      original: r.original,
      incidents: r.incidents
        .filter((i) => !handoff || !i.resolved)
        .map((i) => ({
          id: i.id,
          owner: i.owner,
          task: i.task,
          resolved: i.resolved,
          tickets: i.tickets,
        })),
      seats: r.seats
        .filter((s) => !handoff || s.needs || s.flags.length)
        .map((s) => ({
          learner: s.learner,
          state: s.state,
          mark: s.mark,
          flags: s.flags,
          owner: s.owner,
          task: s.task,
          holder: s.holder,
          finish: s.finish,
          contact: s.contact,
          seen: s.seen,
          makeup: s.makeup,
          transferred: s.transferred,
          cases: s.cases.map((c) => c.id),
          ...(!handoff
            ? {
                started: s.started,
                receipt: s.receipt,
                graded: s.graded,
                returned: s.returned,
                review: s.review,
              }
            : {}),
        })),
    })),
  };
}
