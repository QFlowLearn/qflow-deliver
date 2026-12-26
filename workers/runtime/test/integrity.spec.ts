import { describe, it, expect } from "vitest";
import { compare, frequencies, receiptBursts, type Placement } from "../src/integrity/compare";
import { selectedChoice } from "../src/results/score-amendment-options";

describe("integrity comparisons", () => {
  const answer = (position: number, choice: string | null = "A"): Placement => ({
    position,
    revision: "revision-" + position,
    choice,
    issue: "",
    group: position <= 6 ? "Atlas v4" : "",
    correct: choice === "A",
  });
  it("uses the 38 answered pairs, preserves placements and collapses six dependent questions", () => {
    const left = Array.from({ length: 60 }, (_, i) => answer(i + 1));
    for (const n of [33, 34, 35]) left[n - 1] = answer(n, "B");
    left[38] = answer(39, null);
    left[39] = answer(40, null);
    left[40].issue = "Excluded";
    const right = left.map((item) => ({ ...item })).reverse();
    right[60 - 41].issue = "";
    right[60 - 42].issue = "Excluded";
    right[60 - 39] = answer(39, "A");
    for (const n of [36, 37, 38]) right[60 - n] = answer(n, "C");
    for (let n = 43; n <= 60; n++) right[60 - n].revision = "other-" + n;
    // B is the response identity even when rendered fourth.
    right[60 - 33].choice = selectedChoice({
      answered: 1,
      response_variables_json: JSON.stringify([{ identifier: "RESPONSE", value: "B" }]),
    });
    right.forEach((r, i) => {
      r.position = i + 1;
    });
    const pair = compare(left, right, frequencies([left, right]));
    expect(pair).toMatchObject({
      answered: 38,
      matches: 35,
      correct: 32,
      errors: 3,
      omitted: 2,
      excluded: 2,
      uniqueLeft: 18,
      uniqueRight: 18,
      groups: 33,
      matchingGroups: 30,
    });
    expect(pair.lines.filter((l) => l.group === "Atlas v4")).toHaveLength(6);
    expect(pair.lines.find((l) => l.left === 33)).toMatchObject({
      right: 28,
      outcome: "Same incorrect",
    });
    expect(pair.lines.filter((l) => l.outcome === "Excluded").map((l) => l.left)).toEqual([41, 42]);
  });
  it("puts the same error in two different populations without counting blank, repeated or excluded responses", () => {
    const wrong = answer(8, "B"),
      correct = answer(8);
    for (const same of [80, 2]) {
      const cohort = Array.from({ length: 100 }, (_, i) => [i < same ? wrong : correct]);
      cohort.push([wrong, wrong], [answer(8, null)], [{ ...wrong, issue: "Excluded" }]);
      expect(compare([wrong], [wrong], frequencies(cohort)).lines[0].frequency).toEqual({
        answered: 100,
        same,
      });
    }
  });
  it("does not silently include partial, repeated, changed or ungraded responses", () => {
    const issues = [
      "Pilot or unscored",
      "Changed key",
      "Partial credit",
      "Incompatible response",
      "Ungraded",
    ];
    const list = issues.map((issue, i) => ({ ...answer(i), issue }));
    const pair = compare([...list, answer(10), answer(10)], [...list, answer(10)], new Map());
    expect(pair.answered).toBe(0);
    expect(pair.lines.map((l) => l.outcome)).toEqual([
      ...issues,
      "Repeated revision",
      "Repeated revision",
    ]);
  });
  it("reports 22 receipts in a UTC minute independently of answer times", () => {
    const times = Array(22).fill("2026-01-01T10:00:58Z") as string[];
    expect(receiptBursts([...times, "2026-01-01T10:01:00Z"])).toEqual([
      { minute: "2026-01-01T10:00Z", count: 22 },
    ]);
  });
});
