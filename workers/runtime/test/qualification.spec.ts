import { it, expect } from "vitest";
import { audit, summarize, type Case, type Fact } from "../../../tools/load/ledger";

function sitting(received: number, graded: number, essay = false) {
  const plan: Case[] = [],
    facts: Fact[] = [];
  for (let i = 1; i <= 1000; i++) {
    const key = { tenant: "north", assignment: "spring", learner: "l" + i, attempt: "a" + i };
    const save = { sequence: 1, item: "one", value: "private" + i, receipt: "save" + i };
    const receipt = "r" + i;
    plan.push({
      ...key,
      saves: [save],
      receipt,
      scores: essay ? [] : [i % 2],
      state: i > received ? "offline" : i > graded ? "queued" : essay ? "manual" : "returned",
    });
    facts.push({ ...key, kind: "save", ...save });
    if (i <= received) facts.push({ ...key, kind: "submission", receipt });
    if (i <= graded) {
      facts.push({ ...key, kind: "result", receipt, manual: essay, score: essay ? null : i % 2 });
      if (!essay)
        facts.push({ ...key, kind: "grade", receipt, revision: 0, effective: true, score: i % 2 });
    } else if (i <= received) facts.push({ ...key, kind: "pending", receipt });
  }
  return { plan, facts };
}
it.each([
  [990, 970, 20, 10],
  [1000, 970, 30, 0],
  [1000, 1000, 0, 0],
])(
  "matches %i receipts and %i processed by identity",
  (confirmed, processed, pending, outstanding) => {
    for (const essay of [false, true]) {
      const { plan, facts } = sitting(confirmed, processed, essay);
      expect(audit(plan, facts.reverse())).toEqual({
        errors: [],
        counts: {
          confirmed,
          pending,
          outstanding,
          manual: essay ? processed : 0,
          final: essay ? 0 : processed,
          effective: essay ? 0 : processed,
          held: 0,
        },
      });
    }
  },
);
it("rejects equal counts, stale saves, substituted receipts, foreign scores and duplicate returns without logging values", () => {
  const { plan, facts } = sitting(1000, 1000);
  facts[2] = facts[6];
  facts[8] = { ...facts[8], tenant: "south" };
  facts[12] = { ...facts[0], attempt: "a4", learner: "l4" };
  facts[17] = { ...facts[17], kind: "submission", receipt: "r6" };
  facts.push(facts[23]);
  facts[26] = { ...facts[26], kind: "result", receipt: "r7", manual: false, score: 0 };
  const result = audit(plan, facts);
  expect(result.counts).toBeNull();
  expect(result.errors.sort()).toEqual([
    "a1 result missing",
    "a2 result extra",
    "a3 save extra",
    "a3 save missing",
    "a4 save mismatch",
    "a5 submission mismatch",
    "a6 grade extra",
    "a7 result mismatch",
  ]);
});
it("tracks makeup separately, permits superseded grades, rejects numeric essay defaults and withdrawn activity", () => {
  const key = { tenant: "east", assignment: "fall", learner: "l", attempt: "original" };
  const makeup = { ...key, attempt: "makeup" };
  const plan: Case[] = [
    { ...key, state: "manual", saves: [], receipt: "r", scores: [] },
    { ...makeup, state: "returned", saves: [], receipt: "m", scores: [0, 1] },
    { ...key, attempt: "withdrawn", state: "withdrawn", saves: [], scores: [] },
  ];
  const facts: Fact[] = [
    { ...key, kind: "submission", receipt: "r" },
    { ...key, kind: "result", receipt: "r", manual: true, score: null },
    { ...makeup, kind: "submission", receipt: "m" },
    { ...makeup, kind: "result", receipt: "m", score: 1, manual: false },
    { ...makeup, kind: "grade", receipt: "m", revision: 0, score: 0, effective: false },
    { ...makeup, kind: "grade", receipt: "m", revision: 1, score: 1, effective: true },
  ];
  expect(audit(plan, facts).counts).toMatchObject({ effective: 1, manual: 1 });
  facts[1] = { ...key, kind: "result", receipt: "r", manual: true, score: 0 };
  facts[4] = { ...makeup, kind: "grade", receipt: "m", revision: 0, score: 0, effective: true };
  facts.push({ ...key, attempt: "withdrawn", kind: "submission", receipt: "w" });
  expect(audit(plan, facts).errors).toEqual([
    "original result mismatch",
    "makeup grade mismatch",
    "withdrawn submission extra",
  ]);
});
it("rejects duplicate submissions and missing acknowledgements even after a correct grade arrives", () => {
  const { plan, facts } = sitting(1000, 1000);
  facts.splice(0, 1, facts[1]);
  expect(audit(plan, facts)).toEqual({
    counts: null,
    errors: ["a1 save missing", "a1 submission extra"],
  });
  plan[0].receipt = plan[1].receipt;
  expect(() => audit(plan, facts)).toThrow("repeated receipt");
});
it("keeps errors and timeouts in tail and throughput denominators", () => {
  expect(
    summarize(
      [10, 20, 30, 1000].map((end, i) => ({ phase: "save", ok: i !== 1, start: 0, end })),
      500,
    )[0],
  ).toMatchObject({
    n: 4,
    p50: 20,
    p95: 1000,
    p99: 1000,
    failures: 2,
    timeouts: 1,
    offeredPerSecond: 4,
    achievedPerSecond: 2,
  });
});
