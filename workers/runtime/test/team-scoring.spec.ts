import { test, expect } from "vitest";
import {
  teamReport,
  commitChoice,
  roster,
  type Evidence,
  type Group,
  type Correction,
} from "../src/results/team-scoring";
import { returnScore, type Policy } from "../src/results/team-policy";

function classroom(individual: number | null = 50) {
  const policy: Policy = {
    edition: "class",
    individual,
    feedback: true,
    explain: false,
    credit: [4, 2, 1],
    questions: ["one", "two", "three"].map((id) => ({
      id,
      key: "a",
      prompt: id,
      images: [],
      choices: ["a", "b", "c", "d"].map((id) => ({ id, label: id })),
    })),
  };
  const people: Evidence[] = [
    {
      learner: "lin",
      name: "Lin",
      state: "Submitted",
      adjustments: "",
      attempt: "private",
      scores: {
        one: { score: 1, max: 1, choice: "a" },
        two: { score: 0, max: 1, choice: "b" },
        three: { score: 0, max: 1, choice: null },
      },
    },
  ];
  const members = roster(
    [{ learner: "lin", team: "Blue", recorder: true, participation: "present", reason: "" }],
    people,
  );
  const group: Group = { team: "Blue", submitted: false, tries: [] };
  function answer(item: string, choice: string) {
    group.tries.push(commitChoice(policy, group, item, choice, "lin", "2026-12-01T12:00:00Z"));
  }
  function submit(...changes: Correction[]) {
    group.submitted = true;
    return teamReport(policy, members, [group], people, changes);
  }
  return { answer, submit, group };
}
test("rounds the weighted sum once with a blank and declining credit", () => {
  const { answer, submit } = classroom(55);
  answer("one", "a");
  answer("two", "b");
  answer("two", "c");
  answer("two", "a");

  expect(submit().grades[0]).toMatchObject({
    privateScore: 1,
    shared: 5,
    sharedMax: 12,
    combined: 37.08,
  });
});
test("unweighted return uses the private denominator even with a submitted zero", () => {
  const { submit } = classroom(null);
  const grade = submit().grades[0];
  expect(grade).toMatchObject({ shared: 0, combined: null, status: "Ready" });
  expect(returnScore(grade)).toEqual({ score: 1, maximum: 3 });
});
test("replay uses the earliest accepted response without rewriting the original award", () => {
  const { answer, submit, group } = classroom();
  answer("one", "b");
  expect(() => answer("one", "b")).toThrow(/committed/);
  answer("one", "a");
  expect(() => answer("one", "c")).toThrow(/closed/);
  expect(submit().teams[0].points).toBe(2);
  const revised = submit({ item: "one", action: "accept-additional-response", choice: "b" });
  expect(revised.teams[0].points).toBe(4);
  expect(revised.conflicts).toEqual(["Blue · Q1"]);
  expect(group.tries.map((t) => t.earned)).toEqual([0, 2]);
  expect(() => answer("two", "a")).toThrow();
});
test("full credit covers a blank while exclusion removes the earned points and maximum", () => {
  const { answer, submit } = classroom();
  answer("one", "a");
  const revised = submit(
    { item: "one", action: "exclude-from-score", choice: null },
    { item: "two", action: "award-full-credit", choice: null },
  );
  expect(revised.grades[0]).toMatchObject({ shared: 4, sharedMax: 8 });
  expect(revised.conflicts).toEqual([]);
});
