import { expect, it } from "vitest";
import type { Activity, FollowUpPlan, Work, Evidence } from "@harbor/attempt-protocol";
import { proposed, revision } from "../src/results/follow-up-plan";
import { availableDecisions, record, checklist, state } from "../src/results/follow-up";
import { outcomes } from "../src/results/follow-up-report";
import { evaluate, type Standard } from "../src/results/standard";
const task: Activity = {
  title: "Isolation",
  action: "Demonstrate isolation",
  why: "Practice",
  resource: "Lab manual",
  days: 7,
  contact: "Tutor",
  retry: "Repeat",
  verifier: "Supervisor",
  criteria: "Private rubric",
};
const plan: FollowUpPlan = {
  version: 1,
  edition: "circuits",
  reviewer: "chair",
  approved: "2026-10-01",
  tasks: [
    { index: 0, scope: "overall", activity: { ...task, title: "Tutorial", check: "quiz-v2" } },
    { index: 1, scope: "safety", activity: task },
  ],
};
const standard: Standard = {
  edition: plan.edition,
  rules: [
    { label: "Overall", unit: "percent", value: "70", ids: ["core", "lab"] },
    { label: "Safety", unit: "points", value: "8", ids: ["lab"] },
  ],
};
function decide(total: number | null, lab: number, max = 10) {
  return evaluate(
    standard,
    [
      { item_id: "lab", score: lab, max_score: max },
      { item_id: "core", score: total === null ? null : total - lab, max_score: 90 },
    ],
    0,
  );
}
it("distinguishes equal scores, missing work, both exact boundaries and a disputed denominator", async () => {
  const decisions = [
    decide(84, 7),
    decide(84, 8),
    decide(69, 9),
    decide(69, 7),
    decide(70, 8),
    decide(null, 7),
    undefined,
  ];
  const queues = decisions.map((d) => proposed(plan, d));
  expect(queues.map((q) => q.map((a) => a.task.title))).toEqual([
    ["Isolation"],
    [],
    ["Tutorial"],
    ["Tutorial", "Isolation"],
    [],
    [],
    [],
  ]);
  expect(queues.flat()).toHaveLength(4);
  expect(decisions.filter((d) => d && d.state !== "Pending")).toHaveLength(5);
  expect(proposed(plan, decide(69, 7, 7))).toEqual([]);
  expect(proposed(undefined, decide(69, 7))).toEqual([]);
  expect(proposed(plan, decide(69.999999, 8))).toHaveLength(1);
  expect(
    proposed(
      { ...plan, tasks: [{ ...plan.tasks[0], activity: { ...task } }, plan.tasks[1]] },
      decisions[3],
    ),
  ).toEqual([{ task, indices: [0, 1] }]);
  expect(await revision(task)).not.toBe(await revision({ ...task, criteria: "Second rubric" }));
});
const now = "2026-10-01T20:00:00Z";
const source: Evidence = {
  result: "final",
  attempt: "first",
  decision: decide(84, 7),
  at: now,
  released: now,
};
function row(): Work {
  return {
    name: "Sam",
    learner: "s",
    section: "lab",
    key: "key",
    task,
    indices: [1],
    source,
    history: [],
    checks: [],
    status: "Proposed",
  };
}
const owners = [{ id: "t", name: "Tutor" }];
function apply(r: Work, action: string, extra: object = {}) {
  r.status = state(r);
  const entry = record(r, owners, "t", { action, ...extra }, now, "America/New_York");
  r.history.push(entry);
  return entry;
}
it("requires a live owner, a released decision, an actionable retry and a reason for corrections", () => {
  const r = row();
  expect(() =>
    apply({ ...r, source: { ...source, released: undefined } }, "Release", { due: "2026-10-03" }),
  ).toThrow(/Release/);
  expect(() => apply(r, "Release", { owner: "revoked", due: "2026-10-03" })).toThrow(/verifier/);
  apply(r, "Release", { due: "2026-10-03" });
  expect(() => apply(r, "Unable to observe")).toThrow(/next action/);
  apply(r, "Needs another attempt", { next: "Return Monday" });
  apply(r, "Extend", { reason: "Accommodation", due: "2026-10-21" });
  apply(r, "Verified", { note: "Private event" });
  expect(() => apply(r, "Unable to observe", { next: "Return Tuesday" })).toThrow(/reason/);
  r.indices = [];
  expect(state(r)).toBe("Review withdrawal");
  expect(checklist([r], "UTC")[0].due).toBe("");
  apply(r, "Withdraw", { reason: "Exclusion" });
  r.indices = [1];
  expect(state(r)).toBe("Reconcile");
  expect(apply(r, "Reuse evidence", { reason: "Reinstated" })).toMatchObject({
    status: "Verified",
    due: "2026-10-21",
  });
  expect(JSON.stringify(checklist([r], "UTC"))).not.toMatch(
    /Private|Accommodation|criteria|final|84/,
  );
});
it("matches only the designated assignment, holds pending checks and disputes corrected passes", () => {
  const r = row();
  r.task = plan.tasks[0].activity;
  r.indices = [0];
  r.source = { ...source, decision: decide(69, 9) };
  const attempts: Evidence[] = [];
  r.checks = [{ id: "assigned", title: "Quiz", attempts }];
  expect(() => apply(r, "Release", { assignment: "practice", due: "2026-10-08" })).toThrow(
    /approved check/,
  );
  apply(r, "Release", { assignment: "assigned", due: "2026-10-08" });
  function check(n: number, score: number | null, rev = 0): Evidence {
    return {
      attempt: "attempt" + n,
      result: "check" + n,
      at: now,
      released: score === null ? undefined : now,
      decision: evaluate(
        { edition: "check-v2", rules: [{ label: "Quiz", unit: "points", value: "4", ids: ["q"] }] },
        [{ item_id: "q", score, max_score: 5 }],
        rev,
      ),
    };
  }
  attempts.unshift(check(1, 3));
  expect(apply(r, "Record check", { next: "Retake" }).status).toBe("Needs another attempt");
  attempts.unshift(check(2, null));
  expect(() => apply(r, "Record check", { reason: "Second attempt" })).toThrow(/released/);
  attempts[0] = check(2, 4);
  expect(apply(r, "Record check", { reason: "Second attempt" }).status).toBe("Verified");
  expect(checklist([r], "UTC")[0].attempts?.map((a) => a.state)).toEqual(["Meets", "Below"]);
  attempts[0] = check(2, 3, 1);
  expect(state(r)).toBe("Review check");
  expect(() => apply(r, "Reuse evidence", { reason: "Old result" })).toThrow(/matching/);
  expect(r.history[0].source.decision?.requirements[0].earned).toBe("69");
});
it("counts people, excludes withdrawals and suppresses small outcomes and methods", () => {
  const entry = apply(row(), "Release", { due: "2026-10-08" });
  const records = Array.from({ length: 18 }, (_, i) => [
    {
      ...entry,
      status: i < 11 ? "Verified" : i < 13 ? "Waived" : i < 16 ? "Open" : "Withdrawn",
      check: i < 7 ? source : undefined,
    },
  ]);
  records[0].push(records[0][0]);
  expect(outcomes(records, 2)).toBe(
    "Follow-up · 11 of 16 verified (7 check, 4 observed), 2 waived, 3 open, 2 withdrawn.",
  );
  expect(outcomes(records, 5)).toContain("suppressed");
  expect(outcomes(records.slice(0, 11), 5)).toContain("methods suppressed");
  expect(outcomes([], 2)).toBe("");
});

it("keeps a waiver distinct from verification through correction, withdrawal and reversal", () => {
  const r = row();
  expect(() => apply(r, "Waive")).toThrow(/reason/);
  apply(r, "Defer", { due: "2026-10-08", reason: "Schedule conflict" });
  apply(r, "Waive", { reason: "Alternative program" });
  expect(checklist([r], "UTC")[0]).toMatchObject({ status: "Waived", due: "" });
  r.indices = [];
  apply(r, "Withdraw", { reason: "Meets on corrected result" });
  r.indices = [1];
  expect(() => apply(r, "Reuse evidence", { reason: "Restored" })).toThrow(/matching/);
  expect(() => apply(r, "Reconcile", { reason: "Restored", due: "2025-03-01" })).toThrow(/future/);
  apply(r, "Reconcile", { reason: "Restored", due: "2026-10-15" });
  const student = checklist([r], "UTC")[0];
  expect(student.history.map((h) => h.status)).toEqual(["Deferred", "Waived", "Withdrawn", "Open"]);
  expect(student.due).toBe("2026-10-15");
  expect(JSON.stringify(student)).not.toContain("Alternative program");
});
it("does not resurrect a verification the observer corrected", () => {
  const r = row();
  apply(r, "Release", { due: "2026-10-08" });
  apply(r, "Verified");
  apply(r, "Unable to observe", { reason: "Wrong attendance row", next: "Reschedule" });
  expect(() => apply(r, "Reuse evidence", { reason: "Recheck" })).toThrow(/matching/);
  expect(() =>
    record(r, owners, "other", { action: "Verified", reason: "Another scorer" }, now, "UTC"),
  ).toThrow(/assigned observer/);
});

it("offers observation outcomes only to the assigned verifier and hides unavailable evidence", () => {
  const r = row();
  expect(availableDecisions(r, "t")).toEqual(["Release", "Defer", "Waive"]);
  apply(r, "Release", { due: "2026-10-03" });
  expect(availableDecisions(r, "t")).toContain("Verified");
  expect(availableDecisions(r, "other")).not.toContain("Verified");
  expect(availableDecisions(r, "t")).not.toContain("Reuse evidence");
  apply(r, "Verified");
  expect(availableDecisions(r, "t")).toContain("Reuse evidence");
  r.indices = [];
  expect(availableDecisions(r, "t")).toEqual(["Withdraw"]);
  expect(availableDecisions({ ...r, source: undefined }, "t")).toEqual([]);
});
