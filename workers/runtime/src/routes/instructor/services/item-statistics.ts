import type { ExamItemStatistics } from "@harbor/attempt-protocol";
import type { ReportingItemResultRow } from "./types";

type Observation = Pick<
  ReportingItemResultRow,
  "attempt_result_id" | "item_id" | "score" | "max_score" | "base_score" | "base_max_score"
>;
type Attempt = { form: string; binary: number; other: number; complete: boolean };

// A form is the set of delivered item IDs and weights. Shuffling does not create a new form.
export function itemStatistics(rows: readonly Observation[], basis: "original" | "current") {
  const attempts = new Map<string, Observation[]>();
  for (const row of rows) {
    const group = attempts.get(row.attempt_result_id) ?? [];
    group.push(row);
    attempts.set(row.attempt_result_id, group);
  }
  const byItem = new Map<
    string,
    { score: number | null; max: number | null; attempt: Attempt }[]
  >();
  for (const group of attempts.values()) {
    const attempt: Attempt = { form: "", binary: 0, other: 0, complete: true };
    const form: string[] = [];
    for (const row of group) {
      const score = basis === "original" ? (row.base_score ?? row.score) : row.score;
      const max = basis === "original" ? (row.base_max_score ?? row.max_score) : row.max_score;
      form.push(JSON.stringify([row.item_id, max]));
      if (max !== 0) {
        if (score === null || max === null) attempt.complete = false;
        // Remove the target from the integer subtotal before adding fractional points.
        // Otherwise (1 + 0.1) - 1 creates artificial variation against 0.1.
        else if (max === 1 && (score === 0 || score === 1)) attempt.binary += score;
        else attempt.other += score;
      }
      const entries = byItem.get(row.item_id) ?? [];
      entries.push({ score, max, attempt });
      byItem.set(row.item_id, entries);
    }
    attempt.form = JSON.stringify(form.sort());
  }
  const result = new Map<string, ExamItemStatistics>();
  for (const [id, entries] of byItem) {
    const scored = entries.filter((e) => e.score !== null && e.max !== null && e.max > 0);
    const fullCredit = scored.filter((e) => e.score === e.max).length;
    const stats: ExamItemStatistics = {
      scored: scored.length,
      fullCredit,
      correctFraction: null,
      pointBiserial: null,
      sampleSize: 0,
      unavailable: null,
    };
    result.set(id, stats);
    if (!scored.length) {
      stats.unavailable = entries.every((e) => e.max === 0)
        ? "Excluded from scoring"
        : "No scored responses";
      continue;
    }
    if (scored.some((e) => e.max !== 1 || (e.score !== 0 && e.score !== 1))) {
      stats.unavailable = "Requires binary, one-point scoring";
      continue;
    }
    stats.correctFraction = fullCredit / scored.length;
    const comparable = scored.filter((e) => e.attempt.complete);
    if (new Set(comparable.map((e) => e.attempt.form)).size > 1) {
      stats.unavailable = "Different exam forms cannot be pooled";
      continue;
    }
    stats.sampleSize = comparable.length;
    if (comparable.length < 2) {
      stats.unavailable = "Fewer than two complete attempts";
      continue;
    }
    // Pearson correlation between binary credit and remaining points. Center the rest
    // scores before summing squares so large, nearly equal totals retain precision.
    const rest = comparable.map((e) => e.attempt.other + (e.attempt.binary - Number(e.score)));
    const n = rest.length;
    const correct = comparable.filter((e) => e.score === 1).length;
    if (!correct || correct === n) {
      stats.unavailable = "No variation in item credit";
      continue;
    }
    const total = rest.reduce((a, b) => a + b, 0);
    const mean = total / n;
    const varianceSum = rest.reduce((sum, y) => sum + (y - mean) ** 2, 0);
    if (rest.every((y) => y === rest[0])) {
      stats.unavailable = "No variation in remaining scores";
      continue;
    }
    const correctSum = rest.reduce((sum, y, i) => sum + (comparable[i].score === 1 ? y : 0), 0);
    const r =
      (n * correctSum - correct * total) / Math.sqrt(correct * (n - correct) * n * varianceSum);
    stats.pointBiserial = Math.max(-1, Math.min(1, r));
  }
  return result;
}
