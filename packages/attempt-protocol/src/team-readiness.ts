export type TeamRules = {
  edition: string;
  credit: number[];
  individual: number | null;
  feedback: boolean;
  explain: boolean;
};
export type TeamMember = {
  learner: string;
  team: string;
  recorder: boolean;
  participation: "present" | "absent" | "excused" | "makeup";
  reason: string;
};
export type TeamTry = { item: string; choice: string; actor: string; at: string; earned: number };
export type TeamGrade = {
  learner: string;
  team: string;
  privateScore: number | null;
  privateMax: number;
  shared: number | null;
  sharedMax: number;
  combined: number | null;
  status: string;
  reason: string;
};
export type TeamReport = {
  grades: TeamGrade[];
  questions: {
    item: string;
    individual: number;
    first: number;
    solved: number;
    improved: number;
    disagreements: number;
  }[];
  conflicts: string[];
  teams: { team: string; points: number; tries: TeamTry[]; submitted: boolean }[];
};
export type TeamDashboard = {
  rules: TeamRules;
  open: boolean;
  members: (TeamMember & { name: string; state: string; adjustments: string })[];
  report: TeamReport;
  releases: { at: string; reason: string; report: TeamReport }[];
  audit: { actor: string; kind: string; at: string; reason: string }[];
};
export type TeamView = {
  instructions: readonly import("@harbor/content-model").AssessmentInstructionBlock[];
  team: string;
  recorder: boolean;
  submitted: boolean;
  questions: {
    id: string;
    prompt: string;
    choices: { id: string; label: string }[];
    tries: string[];
    closed: boolean;
    remaining: number;
    next: number | null;
    correct: boolean | null;
    images: { url: string; alt: string }[];
  }[];
  grade?: TeamGrade;
};
