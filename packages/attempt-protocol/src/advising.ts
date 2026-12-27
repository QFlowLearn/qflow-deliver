import type { Decision } from "./standard";
export interface Rule {
  kind: "Standard" | "Competency" | "Overdue";
  days: number;
  count: number;
  minimum: number;
  missing: "Skip" | "Break";
  competency: string;
  threshold: number;
}
export interface Points {
  earned: number;
  possible: number;
  items: number;
}
export interface Observation {
  assignment: string;
  title: string;
  date: string;
  makeup: boolean;
  result?: string;
  revision?: number;
  decision?: Decision;
  released?: string;
  status: "Missing" | "Excluded" | "Superseded" | "Released" | "Insufficient";
  total?: Points;
  skills: Record<string, Points>;
}
export interface AdvisingSource extends Observation {
  scores: { position: number | null; earned: number | null; possible: number | null }[];
}
export interface ReleasedTask {
  id: number;
  course: string;
  title: string;
  status: string;
  group: "Open" | "Paused" | "Past";
  due: string;
  zone: string;
  overdue: boolean;
}
export interface TaskDetail extends ReleasedTask {
  message: number;
  acknowledged: string | null;
  checkAssignment?: string;
  instructions: import("./follow-up").Checklist;
}
export interface ExamPlan {
  review?: { reason: string; at?: string };
  acknowledged?: string;
  assignment: string;
  course: string;
  activity: string;
  edition: string;
  zone: string;
  status: string;
  group: ReleasedTask["group"];
  requirements: string[];
  changes: { at: string; status: string; due: string; action: string; check?: string }[];
}
export interface LegacyMatch {
  learner: string;
  name: string;
  plan: Plan;
  status: "Matched" | "Ambiguous" | "Unmatched";
  candidates: { id: string; course: string; title: string; due: string; match: boolean }[];
}
export interface Plan {
  exam?: ExamPlan;
  id: string;
  title: string;
  url: string;
  due: string;
  verified: string | null;
}
export interface Reason {
  rule: Rule;
  description: string;
  evidence: Observation[];
  plan?: Plan;
}
export interface Instructions {
  id: number;
  instructions: string;
  due: string;
  plan: Plan | null;
  completed: string | null;
}
export const advisingActions = ["Acknowledge", "Refer", "Follow up", "Release", "Close"] as const;
export interface CaseEvent {
  id: number;
  actor: string;
  created: string;
  action: (typeof advisingActions)[number];
  owner: string;
  due: string;
  note: string;
  instructions: string | null;
  plan: Plan | null;
  completed: string | null;
  evidence: Reason[];
}
export interface Person {
  id: string;
  name: string;
}
export interface StudentCase extends Person {
  timeline: Observation[];
  plans: Plan[];
  history: CaseEvent[];
  reasons: Reason[];
  status: "Resolved" | "New" | "Monitoring" | "Closed" | "Acknowledged" | "Referred" | "Follow-up";
}
export interface AdvisingHome {
  programs: { id: string; name: string; role: string }[];
  tasks: Instructions[];
  followUp: ReleasedTask[];
}
export interface Queue {
  legacy?: LegacyMatch[];
  students: StudentCase[];
  staff: Person[];
  skills: Person[];
  rules: { id: string; rule: Rule; description: string }[];
}
export function describeRule(r: Rule, skill: string) {
  if (r.kind === "Overdue")
    return "Follow-up overdue by at least " + r.days + (r.days === 1 ? " day" : " days");
  return (
    r.count +
    " consecutive " +
    (r.kind === "Standard"
      ? "missed exam standards"
      : skill + " results below " + r.threshold + "%") +
    " · " +
    r.days +
    " days · ≥" +
    r.minimum +
    " scored items · " +
    r.missing +
    " gaps · latest released attempt per requirement"
  );
}
export function pointsLabel(p?: Points) {
  return p?.possible
    ? p.earned +
        "/" +
        p.possible +
        " (" +
        Number(((100 * p.earned) / p.possible).toFixed(2)) +
        "%, " +
        p.items +
        " items)"
    : "—";
}
