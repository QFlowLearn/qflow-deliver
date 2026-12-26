export const dispositions = [
  "No concern",
  "Insufficient evidence",
  "Referred for independent investigation",
] as const;
export type IntegrityFinding = (typeof dispositions)[number];
export type Stage = "Intake" | "Triage" | "Under review" | "Closed" | "Referred" | "Appeal";
export type ComparisonLine = {
  left: number | null;
  right: number | null;
  revision: string;
  group: string;
  outcome: string;
  frequency?: { same: number; answered: number };
};
export type Comparison = {
  lines: ComparisonLine[];
  answered: number;
  matches: number;
  correct: number;
  errors: number;
  omitted: number;
  excluded: number;
  uniqueLeft: number;
  uniqueRight: number;
  groups: number;
  matchingGroups: number;
};
export type IntegrityActivity = { at: string; event: string; subject: string; received?: string };
export type IntegrityEvidence = {
  method: string;
  attempts: string[];
  forms: string[];
  comparison: Comparison | null;
  population: number;
  timeline: IntegrityActivity[];
  corrections: string[];
  provider: string[];
  exposure: { form: string; shared: number }[];
  bursts: { minute: string; count: number }[];
};
export type IntegrityCaseEvent = {
  id: number;
  actor: string;
  at: string;
  action: string;
  stage: Stage;
  owner: string;
  rationale: string;
  first_attempt: string | null;
  second_attempt: string | null;
  disposition: IntegrityFinding | null;
  snapshot: IntegrityEvidence | null;
};
export type CaseHeader = {
  id: string;
  source: string;
  reference: string;
  opened: string;
  expires: string;
  owner: string;
  stage: Stage;
};
export type CaseDetail = {
  record: CaseHeader;
  history: IntegrityCaseEvent[];
  current: IntegrityEvidence;
  changes: string[];
  access: { actor: string; at: string; operation: string }[];
};
export interface IntegrityDesk {
  actor: string;
  admin: boolean;
  days: number | null;
  reviewers: { id: string; name: string }[];
  attempts: {
    id: string;
    name: string;
    learner: string;
    assignment: string;
    title: string;
    submitted: string;
    items: number;
    eligible: number;
  }[];
  sources: { id: string; source: string; label: string }[];
  cases: CaseHeader[];
  bursts: { minute: string; count: number }[];
  detail: CaseDetail | null;
  preview?: IntegrityEvidence;
}

export function disclosureText(key: string, decision: IntegrityCaseEvent) {
  return [
    "Exam integrity review",
    "Reference " + key,
    "Decision date " + decision.at,
    decision.action,
    "Outcome: " + decision.disposition,
    "This review does not change a grade or determine misconduct.",
  ].join("\n");
}
