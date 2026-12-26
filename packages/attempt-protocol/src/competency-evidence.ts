export interface Competency {
  provider: string | null;
  id: string;
  version: string | null;
  uri: string | null;
  label: string | null;
}
export function competencyKey(c: Competency) {
  return JSON.stringify([c.provider, c.id, c.version, c.uri]);
}
export interface EvidenceCatalog {
  annualAccess?: boolean;
  assignments: {
    id: string;
    title: string;
    version: string;
    unmapped: number;
    competencies: Competency[];
    sections: string[];
  }[];
  sections: { id: string; title: string }[];
  minimum: number;
}
export interface EvidenceFilter {
  assignmentIds: string[];
  section: string | null;
  from: string;
  to: string;
  policy: "first" | "latest";
  competency: string;
}
export interface EvidenceCounts {
  learners: number;
  observations: number;
  earned: number;
  possible: number;
  excluded: number;
  missing: number;
}
export interface EvidenceRow {
  followUp?: string;
  assignmentId: string;
  title: string;
  version: string;
  unmapped: number;
  unmappedItems: number[];
  incompatibleItems: number[];
  incompatible: number;
  aligned: number;
  status:
    | "Scored"
    | "Suppressed"
    | "No aligned items"
    | "No results"
    | "Excluded"
    | "Missing scores"
    | "Incompatible version";
  counts: EvidenceCounts | null;
  first: string | null;
  last: string | null;
  items: (EvidenceCounts & {
    number: number;
    originalEarned: number;
    originalPossible: number;
    revisions: { id: string; action: string; status: string; date: string }[];
  })[];
  report: {
    id: string;
    edition: number;
    approvedAt: string;
    reviewedAt: string;
    role: string;
    revisions: number;
    changed: boolean;
  } | null;
}
export interface EvidenceSnapshot {
  filter: EvidenceFilter;
  standard: Competency;
  cohort: string;
  minimum: number;
  generatedAt: string;
  rows: EvidenceRow[];
}
export interface EvidenceAction {
  action: string;
  role: string;
  followUp: string;
}
export interface EvidenceWorkspace extends EvidenceSnapshot {
  actions: (EvidenceAction & { date: string })[];
  packets: { id: string; date: string }[];
}
export function observed(counts: EvidenceCounts | null) {
  return counts && counts.possible > 0 ? (counts.earned * 100) / counts.possible : null;
}
export function comparison(rows: EvidenceRow[]) {
  const scored = rows
    .filter((r) => r.counts?.possible)
    .sort((a, b) => a.first!.localeCompare(b.first!));
  if (scored.length < 2) return null;
  const first = scored[0],
    last = scored[scored.length - 1];
  const delta = observed(last.counts)! - observed(first.counts)!;
  const participants = last.counts!.learners - first.counts!.learners;
  return (
    last.title +
    " compared with " +
    first.title +
    ": " +
    (delta > 0 ? "+" : "") +
    Number(delta.toFixed(2)) +
    " percentage points. " +
    (participants
      ? Math.abs(participants) +
        (participants < 0 ? " fewer" : " more") +
        (Math.abs(participants) === 1 ? " learner participated. " : " learners participated. ")
      : "") +
    "Participants and items may differ. This does not measure individual growth or the effect of instruction."
  );
}
export const evidenceDefinitions = [
  "One submission per learner per assignment, first or latest by submission time within the inclusive UTC dates. Only completed or rescored results for the assigned version are eligible. Sequenced results are omitted. Section membership is current at export.",
  "Comparisons use the earliest and latest contributing assessments by first submission. Original item points precede scoring corrections. Current points reflect all applied revisions.",
  "Observed percentage = 100 × total earned / total possible. Assignment mastery averages item percentages instead. Each scored item counts once for the selected competency. Do not add overlapping competency totals.",
  "Learners are distinct contributors with scored observations. Items are published mappings. Observations are delivered item results with a score and positive possible points. Missing scores and zero-point exclusions contribute neither earned nor possible points. A scored zero counts.",
  "Item numbers are positions in the published item inventory sorted by item ID. Unmapped items lack a stable reference. Provider, standard ID, version and URI must match. Unknown versions are separate from named versions.",
  "Small groups are withheld at the assignment and item level. A changed report indicates later scoring or submissions on the assignment. Performance reports use their own cohort and attempt selection.",
];
