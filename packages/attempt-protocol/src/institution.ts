export const institutionRoles = {
  support: "Support agent",
  manager: "Program access manager",
  scheduler: "Scheduler",
  coordinator: "Exam coordinator",
  invigilator: "Room proctor",
  scorer: "Scorer",
  advisor: "Advisor",
  lead: "Advising lead",
  approver: "Annual report approver",
} as const;
export type InstitutionRole = keyof typeof institutionRoles;
export type UnitKind = "school" | "program" | "period" | "cohort" | "course";
export type CampusName = { id: string; name: string };
export type CampusUnit = CampusName & {
  kind: UnitKind;
  parent: string | null;
  period: string | null;
  owner: string | null;
  retired: string | null;
};
export type CampusSection = CampusName & { source: string; external: string; synced: string };
export type CampusExam = CampusName & {
  course: string | null;
  expected: string | null;
  published: number;
};
export type CampusPolicy = { scope: string; minutes: number | null; readiness: number | null };
export type CampusGrant = {
  effects?: string[];
  id: string;
  scope: string;
  actor: string;
  role: string;
  issuer: string;
  expires: string | null;
  revoked: string | null;
  issued: string;
};
export type InstitutionWorkspace = {
  admin: boolean;
  units: CampusUnit[];
  sections: CampusSection[];
  exams: CampusExam[];
  people: (CampusName & { email: string | null })[];
  members: { section: string; learner: string }[];
  links: { course: string; cohort: string }[];
  classes: { course: string; section: string }[];
  grants: CampusGrant[];
  policies: CampusPolicy[];
  history: { at: string; actor: string; operation: string; scope: string; summary: string }[];
};
export type InstitutionPreview = {
  summary: string;
  changes: string[];
  errors: string[];
  warnings: string[];
  token: string;
};
export type TimingPreview = {
  exam: string;
  source: string;
  minutes: number | null;
  readiness: boolean;
  conflict: string;
  published: boolean;
  republish: boolean;
  people: { name: string; effective: number | null; original: number | null; source: string }[];
};
