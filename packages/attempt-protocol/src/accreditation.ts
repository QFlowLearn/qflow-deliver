export const evidenceKinds = [
  "Attainment",
  "Report",
  "Competency",
  "Follow-up",
  "Document",
] as const;
export type EvidenceKind = (typeof evidenceKinds)[number];
export type ReviewRole = "Chair" | "Reader" | "Contributor";
export interface Requirement {
  code: string;
  parent: string;
  wording: string;
  requires: EvidenceKind[];
  previous: string[];
}
export interface FrameworkPreview {
  requirements: Requirement[];
  errors: string[];
  changes: string[];
}
export interface CycleDefinition {
  name: string;
  edition: string;
  reference: string;
  from: string;
  to: string;
  cohort: string;
  committee: string;
  owner: string;
  due: string;
  checkpoints: string[];
  target: number;
  raw: string;
  receipt: FrameworkPreview;
}
export interface ReviewCycle extends CycleDefinition {
  id: string;
  previous: string | null;
  reviewer: string;
  created: string;
}
export type Gap =
  | "Missing"
  | "Stale"
  | "Incompatible"
  | "Suppressed"
  | "Awaiting approval"
  | "Sufficient";
export type Measure = { met: number; eligible: number; method: string; definition: string };
export type ProgramSource = {
  id: string;
  kind: EvidenceKind;
  label: string;
  edition: string;
  date: string;
  mapping: string;
  courses: string[];
  issue?: Gap;
  summary: string;
  measure?: Measure;
  replaces?: string;
  replacement?: string;
};
export type ReviewEntry = {
  id: number;
  at: string;
  actor: string;
  code: string;
  action: string;
  reason: string;
  publicSummary?: string;
  owner?: string;
  due?: string;
  mapping?: string;
  edition?: string;
  coverage?: string;
  source?: string;
  kind?: EvidenceKind;
  access?: string;
  expires?: string;
  reference?: string;
  checkpoint?: string;
  plan?: string;
  success?: string;
  expected?: string;
  basis?: number[];
  origin?: string;
};
export type EvidenceLink = { entry: ReviewEntry; source?: ProgramSource; status: Gap; why: string };
export type RegisterRow = {
  requirement: Requirement;
  owner: string;
  due: string;
  gaps: Gap[];
  coverage: string;
  next: string;
  history: ReviewEntry[];
  links: EvidenceLink[];
  missing: EvidenceKind[];
  finding?: ReviewEntry;
  decision?: ReviewEntry;
  revisit: boolean;
  trend: string;
  measurement: string;
};
export interface AccreditationWorkspace {
  selected?: string;
  programs: { id: string; name: string; role: ReviewRole }[];
  program: string;
  role: ReviewRole;
  cycles: { id: string; name: string; edition: string; created: string }[];
  cycle?: ReviewCycle;
  rows: RegisterRow[];
  sources: ProgramSource[];
  preview?: FrameworkPreview;
  members: { actor: string; role: string }[];
  editions: { id: string; created: string }[];
}
export const frameworkTemplate =
  "Code\tParent\tRequirement\tEvidence\tPrevious\nDATA\t\tInterpret unfamiliar data\tAttainment\t\nCAL\t\tFaculty calibration minutes\tDocument\t";
