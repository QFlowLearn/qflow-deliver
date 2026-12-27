import type { Decision } from "./standard";
export type Activity = {
  title: string;
  why: string;
  action: string;
  resource: string;
  contact: string;
  verifier: string;
  retry: string;
  days: number;
  criteria: string;
  check?: string;
};
export type FollowUpPlan = {
  version: 1;
  edition: string;
  approved: string;
  reviewer: string;
  tasks: { index: number; scope: string; activity: Activity }[];
};
export type Evidence = {
  decidedAt?: string | null;
  result: string;
  attempt: string;
  decision?: Decision;
  released?: string;
  at: string;
};
export type RecordEntry = {
  task: Activity;
  action: string;
  status: string;
  at: string;
  actor: string;
  owner: string;
  due: string;
  note: string;
  reason: string;
  next: string;
  source: Evidence;
  indices: number[];
  assignment?: string;
  check?: Evidence;

  showScores: boolean;
};
export type Work = {
  /** Choices for the signed-in faculty member. Only present on instructor responses. */
  actions?: string[];
  learner: string;
  name: string;
  section: string;
  key: string;
  task: Activity;
  indices: number[];
  source?: Evidence;
  history: RecordEntry[];
  status: string;
  checks: { id: string; title: string; attempts: Evidence[] }[];
};
export type Worklist = {
  plan?: FollowUpPlan;
  owners: { id: string; name: string }[];
  rows: Work[];
  rostered: number;
  decided: number;
  pending: string[];
  absent: number;
  zone: string;
};
export type Checklist = {
  reasons?: string[];
  release?: number;
  attempts?: { at: string; state: string; score?: string }[];
  title: string;
  why: string;
  action: string;
  contact: string;
  resource: string;
  verifier: string;
  retry: string;
  status: string;
  due: string;
  zone: string;
  history: {
    at: string;
    status: string;
    next: string;
    edition: number;
    due?: string;
    scores?: string[];
    check?: string;
  }[];
};
