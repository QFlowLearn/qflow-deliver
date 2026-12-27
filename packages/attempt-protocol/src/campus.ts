export interface Connection {
  placement: string | null;
  student: string | null;
  instructor_at: string | null;
  exam: string;
  title: string;
  version: string;
  registration: string;
  context: string;
  subject: string;
  section: string;
  maximum: number;
  owner: string;
  expires: string;
  revoked: string | null;
  verified: string;
  synced: string | null;
  workspace: string | null;
  member: string | null;
  publication: string | null;
  receipt: string | null;
}
export type CampusStage =
  | "Expected"
  | "In progress"
  | "Absent"
  | "Excused"
  | "Awaiting grading"
  | "Held"
  | "Ready"
  | "Returned"
  | "Rejected"
  | "Correction";
export interface CampusGrade {
  learner: string;
  name: string;
  attempt: string | null;
  result: string | null;
  finalization: string | null;
  score: number | null;
  maximum: number | null;
  accepted: string | null;
  previous: number | null;
  previousMax: number | null;
  stage: CampusStage;
  reason: string;
  column: string | null;
  extra: number;
  enrolled: number;
  assigned: number;
  eligible: boolean;
}
export interface CampusOverview {
  sources: { name: string; status: string; updated: string }[];
  platforms: { id: string; issuer: string; deployment: string; updated: string }[];
  launches: {
    registration: string;
    context: string;
    subject: string;
    name: string;
    kind: string;
    at: string;
    roster: number;
    grades: number;
  }[];
  publications: { exam: string; workspace: string; publication: string; version: string }[];
  connections: Connection[];
  history: { operation: string; exam: string; summary: string; at: string; actor: string }[];
  verified: { exam: string; at: string }[];
}
export interface CampusReview {
  subjects?: { subject: string; name: string }[];
  token?: string;
  changes: string[];
  issues: string[];
}
