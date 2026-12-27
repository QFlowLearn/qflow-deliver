import type { Competency } from "./competency-evidence";
export interface AnnualPeriod {
  program?: string;
  from: string;
  to: string;
  cohort: string;
  exclude: string;
  assignments: string[];
  skill: string;
  standard: string;
  threshold: number;
}
export interface AnnualFilter {
  program: string;
  periods: AnnualPeriod[];
  minimum: number;
  target: number;
  equivalence: string;
  scores: "current" | "original";
  policy: "first" | "latest" | "best";
}
export interface Finding {
  finding: string;
  owner: string;
  change: string;
  due: string;
  next: string;
  uncertainty: string;
  supersedes: string;
  explanation: string;
  follows: string;
  outcome: string;
}
export interface AnnualCatalog {
  programs: {
    id: string;
    name: string;
    courses: { id: string; name: string; expected: string; course: string }[];
  }[];
  cohorts: { id: string; name: string }[];
  archive: {
    id: string;
    program: string;
    name: string;
    date: string;
    supersedes: string;
    change: string;
    next: string;
    filter: AnnualFilter;
    finding: Finding;
  }[];
}
export interface Attainment {
  enrolled: number;
  assessed: number;
  sufficient: number;
  met: number;
  missing: number;
  percent: number | null;
}
export interface AnnualRow {
  level: "Program" | "Course" | "Assessment";
  name: string;
  counts: Attainment | null;
  status: string;
}
export interface AnnualSource {
  assignment: string;
  title: string;
  version: string;
  course: string;
  expected: string;
  makeup: boolean;
  mapped: number;
  unmapped: number;
  otherEdition: number;
  revision: string;
}
export interface AnnualYear {
  period: string;
  cohort: string;
  exclude: string;
  skill: Competency;
  rows: AnnualRow[];
  sources: AnnualSource[];
}
export interface AnnualReview {
  program: string;
  filter: AnnualFilter;
  years: AnnualYear[];
  trend: string;
  minimum: number;
  revision: string;
}
export interface AnnualPacket extends AnnualReview {
  id: string;
  date: string;
  finding: Finding;
  changes: string[];
  priorAction: string;
}
export function annualRate(c: Attainment | null) {
  return c?.percent == null ? "—" : Number(c.percent.toFixed(2)) + "%";
}
export function annualTrend(years: AnnualYear[], filter: AnnualFilter) {
  const [a, b] = years;
  const [left, right] = filter.periods;
  const reasons: string[] = [];
  if (left.standard !== right.standard || left.threshold !== right.threshold)
    reasons.push("passing standard changed");
  if (!a.skill.version || !b.skill.version) reasons.push("framework edition unknown");
  if (left.skill !== right.skill && !filter.equivalence)
    reasons.push("framework identities differ without documented equivalence");
  const old = a.rows[0].counts?.percent,
    current = b.rows[0].counts?.percent;
  if (old == null || current == null) reasons.push("attainment unavailable or suppressed");
  if (reasons.length || old == null || current == null) return "No trend · " + reasons.join(", ");
  const change = Number((current - old).toFixed(2));
  return (
    (change === 0
      ? "No change"
      : (change > 0 ? "Increase" : "Decline") +
        " of " +
        Math.abs(change) +
        " percentage point" +
        (Math.abs(change) === 1 ? "" : "s")) +
    (left.skill !== right.skill ? " · documented equivalence" : "")
  );
}
export function annualMethod(r: AnnualReview) {
  const f = r.filter;
  return [
    "Program target: " +
      f.target +
      "% of eligible students meeting the standard. Each learner counts once per period. Missing includes students with fewer than " +
      f.minimum +
      " scored mapped items. They are outside the attainment denominator.",
    (f.scores === "current"
      ? "Current released scores. "
      : "Original points before scoring amendments. ") +
      "Pool earned and possible points across included assessments. Count the " +
      f.policy +
      " released attempt per requirement. A published makeup with eligible results replaces the original. Separate assignments count independently. Zero-point exclusions and pending scores do not count.",
    "Use scheduled dates, inclusive. Enrollments are active program members in the selected cohort, less the excluded section. Course and assessment rows use targeted learners and overlap. Do not sum them.",
    "Mapped items count published questions aligned to the selected competency. Assessed means at least one eligible scored observation. Attainment uses only sufficient evidence. Withhold the entire period if a nonempty group or its measured population is below " +
      r.minimum +
      ".",
    ...r.years.map((y, i) => {
      const p = f.periods[i],
        c = y.skill;
      return (
        y.period +
        " · " +
        y.cohort +
        " · Exclude " +
        y.exclude +
        " · " +
        (c.label ?? c.id) +
        " · " +
        [c.provider, c.id, c.version ?? "Unknown edition", c.uri].filter(Boolean).join(" / ") +
        " · " +
        p.standard +
        " requires " +
        p.threshold +
        "%"
      );
    }),
    ...(f.equivalence ? ["Equivalence: " + f.equivalence] : []),
  ];
}
export function annualSubject(r: AnnualReview) {
  return [
    ...new Set(
      r.years.map(
        (y) => (y.skill.label || y.skill.id) + " · " + (y.skill.version ?? "Unknown edition"),
      ),
    ),
  ].join(" / ");
}
export function annualTables(r: AnnualReview) {
  const row = (label: string, a: AnnualRow) => [
    label,
    ...(a.counts
      ? [
          a.counts.enrolled,
          a.counts.assessed,
          a.counts.sufficient,
          a.counts.met,
          a.counts.missing,
          annualRate(a.counts),
        ].map(String)
      : ["—", "—", "—", "—", "—", "—"]),
    a.status,
  ];
  const headers = [
    "Period",
    "Enrolled",
    "Assessed",
    "Eligible",
    "Met",
    "Missing",
    "Rate",
    "Decision",
  ];
  return [
    {
      title: "Program attainment",
      headers,
      rows: r.years.map((y) => row(y.period, y.rows[0])),
      columns: [105, 54, 56, 50, 37, 52, 53, 109],
    },
    ...r.years.flatMap((y) => [
      {
        title: y.period + " · Courses and assessments",
        headers: ["Scope", ...headers.slice(1)],
        rows: y.rows.slice(1).map((a) => row(a.level + " · " + a.name, a)),
        columns: [123, 54, 56, 50, 37, 52, 53, 91],
      },
      {
        title: y.period + " · Published coverage",
        headers: ["Assessment", "Mapped", "Unmapped", "Other edition", "Released source"],
        columns: [126, 55, 70, 85, 180],
        rows: y.sources.map((s) => [
          s.title + (s.makeup ? " (makeup)" : ""),
          String(s.mapped),
          String(s.unmapped),
          String(s.otherEdition),
          [s.expected, s.assignment, s.version, "Revision " + s.revision.slice(0, 12)].join(" · "),
        ]),
      },
    ]),
  ];
}
export function annualNotes(r: AnnualPacket) {
  const f = r.finding;
  return [
    {
      title: "Committee decision",
      lines: [
        "Finding: " + f.finding,
        "Proposed change: " + f.change,
        "Owner: " + f.owner + " · Due " + f.due + " · Review " + f.next,
        ...(f.uncertainty ? ["Uncertainty: " + f.uncertainty] : []),
        ...(f.follows
          ? ["Follow-up to " + f.follows + " · " + r.priorAction, "Outcome: " + f.outcome]
          : []),
      ],
    },
    ...(f.supersedes
      ? [
          {
            title: "Correction",
            lines: ["Supersedes " + f.supersedes + " · " + f.explanation, ...r.changes],
          },
        ]
      : []),
    { title: "Measure and sources", lines: [...annualMethod(r), "Source snapshot " + r.revision] },
  ];
}
