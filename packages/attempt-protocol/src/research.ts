import type { AnnualReview, AnnualFilter } from "./annual";
export type ResearchItem = {
  assignment: string;
  version: string;
  question: string;
  placement: string;
  mapping: string[];
  exposure: string;
  scored: number | null;
  difficulty: number | null;
  discrimination: number | null;
  distribution: number[] | null;
  corrections: string[];
  reason: string;
};
export type ResearchActivity = {
  exams: number;
  sittings: number;
  students: number;
  submissions: number;
  manual: number | null;
  pending: number | null;
  hours: number | null;
  excluded: number | null;
};
export type ResearchReport = {
  review: AnnualReview;
  activity: (ResearchActivity | null)[];
  items: ResearchItem[][];
  warnings: string[];
  changes: string[];
  revision: string;
  prior: string | null;
};
export type ResearchQuestion = {
  id: string;
  title: string;
  filter: AnnualFilter;
  minimum: number;
  owner: string;
  zone: string | null;
  hour: number | null;
  enabled: number;
  destination: string | null;
  editions: { id: string; cutoff: string; destination: string }[];
  runs: { at: string; status: string }[];
  identifiers: boolean;
};
export const researchRate = (n: number, d: number) => (d ? ((100 * n) / d).toFixed(1) + "%" : "—");
export const researchVersion = "1.0";
export const researchMethods = [
  "Active program members in the selected cohort less exclusions. Each person counts once per period. Cross-listed targets form one course group. Course rows can overlap.",
  "Coverage divides eligible by enrolled. Attainment divides met by eligible. Missing includes insufficient evidence. Pool mapped points across requirements. A released makeup replaces the original. Best uses the highest exam percentage, latest on ties.",
  "Activity counts distinct assessments, room sittings (one per unscheduled assignment), submitters and submitted attempts including repeats. Manual counts graded responses. Pending counts results awaiting review. Mean hours measure elapsed time to result availability, not staff labor.",
  "Item history uses released results in selected periods only. First and repeat refer to observed exposure in this selection. Makeups are separate. Each placement and version stands alone. Imported summaries are excluded.",
  "Difficulty is the fraction correct on binary items. Discrimination correlates credit with remaining points on complete comparable forms. Choice frequencies are anonymous counts in descending order. No answer text or keys are included.",
  "Small cells and complementary rows are withheld together. A dash indicates unavailable or suppressed evidence, never a zero.",
];
