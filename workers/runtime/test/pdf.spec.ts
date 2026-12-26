import { renderReport } from "../src/reports/performance-pdf";
import { it, expect } from "vitest";
import type { PerformanceReport } from "@harbor/attempt-protocol";
const stats = {
  scored: 80,
  fullCredit: 28,
  correctFraction: 0.35,
  pointBiserial: 0.18,
  sampleSize: 80,
  unavailable: null,
};
const sample: PerformanceReport = {
  title: "Foundations of Medicine · Block 2 · Exam 1",
  id: "APR-34A8D126",
  edition: 1,
  version: "av_4a18326f77ff4027bb167c3bad341113",
  revisions: 80,
  role: "instructor",
  reviewedAt: "2026-12-20",
  approvedAt: "2026-12-22",
  distribution: "Faculty and curriculum committee",
  criteria: { maxCorrectPercent: 40, belowCorrelation: 0 },
  submissions: 80,
  retakes: 0,
  missing: 0,
  omitted: 0,
  original: { mean: 75, points: 40 },
  final: { mean: 76, points: 40 },
  increased: 32,
  uniformGain: 1,
  unchanged: 48,
  decreased: 0,
  summary: "",
  decisions: [
    {
      number: "08",
      original: stats,
      final: stats,
      scoring: "Kept original scoring.",
      followUp: "Revisit in class.",
      summary: "The block lead will review confidence intervals.",
      unresolved: false,
    },
    {
      number: "17",
      original: { ...stats, fullCredit: 36, pointBiserial: -0.12 },
      final: { ...stats, fullCredit: 68, pointBiserial: 0.21 },
      scoring: "Accepted an additional answer.",
      followUp: "Revise before reuse.",
      summary: "Two interpretations of the denominator were defensible.",
      unresolved: false,
    },
  ],
};
it("renders a tagged report", async () => {
  const pdf = await renderReport(sample);
  const source = pdf.toString("latin1");
  expect(source).toContain("/StructTreeRoot");
  expect(source).toContain("/Lang (en-US)");
  expect(source.match(/\/Type \/Page\b/g)).toHaveLength(1);
  expect(source.match(/\/S \/TH\b/g)).toHaveLength(11);
  expect(source).not.toMatch(/\/EmbeddedFiles|\/JavaScript/);
});
it("keeps every decision and repeats the table headers on long reviews", async () => {
  const decisions = Array.from({ length: 28 }, (_, i) => ({
    ...sample.decisions[1],
    number: String(i + 1).padStart(2, "0"),
    summary: (sample.decisions[1].summary + " ").repeat(5),
  }));
  const source = (await renderReport({ ...sample, decisions })).toString("latin1");
  const pages = source.match(/\/Type \/Page\b/g)?.length ?? 0;
  expect(pages).toBeGreaterThan(4);
  expect(source.match(/\/S \/TD\b/g)).toHaveLength(4 + 28 * 7);
  const tables = source.match(/\/S \/Table\b/g)?.length ?? 0;
  expect(tables).toBeGreaterThanOrEqual(pages);
  expect(source.match(/\/S \/TH\b/g)?.length).toBeGreaterThanOrEqual(3 * tables + 2);
});
it("refuses missing glyphs instead of silently dropping faculty text", async () => {
  await expect(renderReport({ ...sample, summary: "医学" })).rejects.toThrow("PDF fonts");
});
