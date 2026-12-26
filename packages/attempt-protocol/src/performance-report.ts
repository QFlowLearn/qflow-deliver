import type { ExamItemStatistics, ExamReviewCriteria } from "./instructor";

export interface ReportDecision {
  number: string;
  original: ExamItemStatistics | null;
  final: ExamItemStatistics | null;
  scoring: string;
  followUp: string;
  summary: string;
  unresolved: boolean;
}

export interface PerformanceReport {
  pdfLimitation?: string;
  standardEdition?: string;
  passing?: string;
  followUpMinimum?: number;
  released?: boolean;
  title: string;
  id: string;
  edition: number;
  version: string;
  revisions: number;
  reviewedAt: string | null;
  role: string;
  approvedAt: string | null;
  distribution: string;
  criteria: ExamReviewCriteria;
  submissions: number;
  retakes: number;
  missing: number;
  omitted: number;
  original: { mean: number | null; points: number | null };
  final: { mean: number | null; points: number | null };
  increased: number;
  uniformGain: number | null;
  decreased: number;
  unchanged: number;
  summary: string;
  decisions: ReportDecision[];
}

export interface PerformanceWorkspace {
  amendment?: {
    edition: string;
    previous: string;
    from: string;
    to: string;
    attempts: number;
    impact: string;
  };
  policyHistory?: { actor: string; approved_at: string; reason: string; edition: string }[];
  draft: PerformanceReport;
  editions: { report: PerformanceReport; superseded: boolean }[];
}

// Shared reading order and display precision for the HTML proof and print edition.
export function reportContent(r: PerformanceReport) {
  const date = (iso: string | null) =>
    iso
      ? new Date(iso).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
          timeZone: "UTC",
        })
      : "Pending";
  const mean = (x: number | null) => (x === null ? "Unavailable" : Number(x.toFixed(2)) + "%");
  const credit = (s: ExamItemStatistics | null) =>
    s?.scored ? s.fullCredit + "/" + s.scored : (s?.unavailable ?? "No data");
  const correlation = (s: ExamItemStatistics | null) =>
    s?.pointBiserial == null
      ? (s?.unavailable ?? "No data")
      : Number(s.pointBiserial.toPrecision(4)) + " (n=" + s.sampleSize + ")";
  const points =
    r.original.points === r.final.points
      ? String(r.final.points ?? "Varies")
      : (r.original.points ?? "Varies") + " to " + (r.final.points ?? "Varies");
  const c = r.criteria;
  const change = (count: number, verb: string) =>
    count + " " + (count === 1 ? "score" : "scores") + " " + verb;
  const impact =
    r.submissions === r.missing
      ? "No scores available for comparison."
      : r.increased === 0 && r.decreased === 0
        ? r.unchanged === 1
          ? "One score remained unchanged."
          : "All " + r.unchanged + " scores remained unchanged."
        : change(r.increased, "increased") +
          (r.uniformGain === null
            ? ""
            : " by " +
              Number(r.uniformGain.toPrecision(5)) +
              (r.uniformGain === 1 ? " point" : " points")) +
          ", " +
          r.unchanged +
          " stayed the same and " +
          (r.decreased || "none") +
          " decreased.";
  return {
    label: "Assessment performance report",
    edition: "Edition " + r.edition + "   /   " + r.id,
    metrics: [
      ["Submissions", String(r.submissions)],
      ["Points possible", points],
      ["Original mean", mean(r.original.mean)],
      ["Final mean", mean(r.final.mean)],
    ],
    impact:
      (r.decisions.length && r.reviewedAt
        ? "Faculty reviewed " +
          r.decisions.length +
          (r.decisions.length === 1 ? " item. " : " items. ")
        : "") +
      impact +
      (r.passing ? " " + r.passing : ""),
    scope:
      "Latest scored submission per learner, compared by percentage." +
      (r.retakes ? " Earlier submissions omitted: " + r.retakes + "." : "") +
      (r.omitted ? " Other results outside scope: " + r.omitted + "." : ""),
    warning: r.missing
      ? "Incomplete scores for " +
        r.missing +
        " of " +
        r.submissions +
        " learners. Both means and change counts exclude these learners."
      : "",
    decisions: {
      title: "Faculty decisions",
      headers: ["Item", "Original", "Final", "Decision and follow-up"],
      rows: r.decisions.map((d) => [
        d.number,
        credit(d.original),
        credit(d.final),
        [d.scoring, d.followUp, d.summary].filter(Boolean).join(" "),
      ]),
    },
    statistics: {
      title: "Corrected point-biserial",
      headers: ["Item", "Original", "Final"],
      rows: r.decisions.map((d) => [d.number, correlation(d.original), correlation(d.final)]),
    },
    notes: [
      "Review criteria on original scores, including retakes. " +
        (c.maxCorrectPercent === null
          ? "Correct rate off."
          : "Correct rate at or below " + c.maxCorrectPercent + "%.") +
        " " +
        (c.belowCorrelation === null
          ? "Correlation off."
          : "Correlation below " + c.belowCorrelation + "."),
      "Credit is full-credit responses / scored responses. Scored omissions count. Excluded items have no denominator.",
      "Correlation compares binary item credit with remaining points on the same form. n counts complete pairs.",
    ],
    approval:
      (r.approvedAt ? "Approved by " : "Awaiting approval by ") +
      r.role.replaceAll("-", " ") +
      "   /   " +
      date(r.approvedAt) +
      "   /   Reviewed " +
      date(r.reviewedAt),
    version:
      "Exam version " +
      r.version +
      "   /   " +
      r.revisions +
      (r.revisions === 1 ? " item score revision" : " item score revisions"),
  };
}
