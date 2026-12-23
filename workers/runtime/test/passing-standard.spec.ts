import { it, expect } from "vitest";
import { evaluate, type Standard } from "../src/results/standard";
const rule: Standard = {
  edition: "qualifier",
  rules: [{ label: "Overall", unit: "percent", value: "70", ids: ["core", "tax"] }],
};
const fixed: Standard = { ...rule, rules: [{ ...rule.rules[0], unit: "points", value: "72" }] };
const row = (item_id: string, score: number | null, max_score: number) => ({
  item_id,
  score,
  max_score,
});
it.each([
  [71, 0, "Below", "Meets"],
  [70, 2, "Meets", "Meets"],
  [72, 0, "Meets", "Meets"],
  [69, 2, "Below", "Below"],
  [70, 0, "Below", "Meets"],
  [71.39, 0, "Below", "Meets"],
  [71.4, 0, "Meets", "Meets"],
  [null, 0, "Pending", "Pending"],
  [0, 0, "Below", "Below"],
] as const)("compares %s + %s against the exact 102-point boundary", (core, tax, before, after) => {
  const original = evaluate(rule, [row("tax", tax, 2), row("core", core, 100)], 0);
  expect(original.state).toBe(before);
  expect(original.requirements[0].boundary).toBe("71.4");
  expect(evaluate(rule, [row("core", core, 100), row("tax", 0, 0)], 1).state).toBe(after);
});
it("keeps an absolute minimum after exclusion and treats a zero denominator as pending", () => {
  expect(evaluate(fixed, [row("core", 70, 100), row("tax", 2, 2)], 0).state).toBe("Meets");
  expect(evaluate(fixed, [row("core", 70, 100), row("tax", 0, 0)], 1).state).toBe("Below");
  expect(evaluate(rule, [row("core", 0, 0), row("tax", 0, 0)], 1).state).toBe("Pending");
  expect(evaluate(rule, [row("core", 100, 100)], 1).state).toBe("Pending");
});
it("uses decimal sums even when a binary sum would round down", () => {
  const policy: Standard = { ...fixed, rules: [{ ...fixed.rules[0], value: "0.8" }] };
  expect(evaluate(policy, [row("tax", 0.7, 1), row("core", 0.1, 1)], 0).state).toBe("Meets");
});
it("requires each skill independently and routes impossible decisions to review", () => {
  const policy: Standard = {
    edition: "lab",
    rules: [
      { ...rule.rules[0], ids: ["core", "shared", "safety", "excluded"] },
      { ...fixed.rules[0], label: "Safety", ids: ["shared", "safety", "excluded"], value: "8" },
      { ...rule.rules[0], label: "Interpretation", ids: ["shared"] },
    ],
  };
  const lab = (core: number, safety: number, max: number) =>
    evaluate(
      policy,
      [
        row("shared", 2, 2),
        row("core", core, 90),
        row("safety", safety, 5),
        row("excluded", max ? 1 : 0, max),
      ],
      0,
    );
  expect(lab(77, 4, 3)).toMatchObject({
    state: "Below",
    requirements: [
      { earned: "84", maximum: "100" },
      { earned: "7", maximum: "10", state: "Below" },
      { earned: "2" },
    ],
  });
  expect(lab(62, 5, 3).state).toBe("Meets");
  expect(lab(90, 5, 0)).toMatchObject({
    state: "Pending",
    requirements: [
      { earned: "97" },
      { maximum: "7", boundary: "8", state: "Pending" },
      { state: "Meets" },
    ],
  });
});
