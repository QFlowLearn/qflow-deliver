import { expect, it } from "vitest";
import { frameworkTemplate, type ReviewEntry, type ProgramSource } from "@harbor/attempt-protocol";
import { change, definition } from "../src/accreditation/workflow";
import { previewFramework, register, reaches, rate, trend } from "../src/accreditation/register";

const baseline = "2025-12-31",
  end = "2026-12-31";
const receipt = previewFramework(frameworkTemplate, []);
const settings = {
  from: "2025-01-01",
  to: end,
  checkpoints: baseline + "," + end,
  owner: "Dean",
  due: end,
  committee: "Board",
  target: "80",
  reference: "Handbook",
  name: "Studio",
  edition: "A",
  cohort: "Seniors",
};
const cycle = {
  ...definition(settings, receipt, frameworkTemplate),
  id: "1",
  created: baseline,
  reviewer: "Chair",
  previous: null,
};
function result(id: string, date: string, met: number, eligible: number): ProgramSource {
  return {
    id,
    date,
    label: id,
    edition: "A",
    kind: "Attainment",
    summary: "Approved",
    mapping: "DATA",
    courses: ["STAT"],
    measure: { met, eligible, method: "Eligible students once", definition: "75% across 2 items" },
  };
}
function review(code = "DATA") {
  const entries: ReviewEntry[] = [],
    sources: ProgramSource[] = [];
  const row = (today = end) =>
    register(cycle, entries, sources, today).find((r) => r.requirement.code === code)!;
  function record(action: string, fields: Record<string, unknown> = {}) {
    const event = change(
      { action, reason: "Reviewed by committee", ...fields },
      row(),
      cycle,
      sources,
      end,
    );
    const id = entries.length + 1;
    entries.push({ ...event, id, actor: "Committee", at: end });
    return id;
  }
  function attach(s: ProgramSource) {
    sources.push(s);
    return record("Link", { checkpoint: s.date, access: "External", source: s.id });
  }
  return { row, record, attach };
}
it("requires implementation, remeasurement and an exact target before closure, preserving the signed basis after correction", () => {
  const { row, record, attach } = review();
  const first = attach(result("first", baseline, 72, 100));
  record("Accept", { link: first });
  expect(row().measurement).toContain("8 percentage points below");
  record("Finding", {
    checkpoint: end,
    plan: "Two guided labs",
    expected: "Annual packet",
    success: "80%",
    owner: "Lab director",
    due: end,
  });
  expect(() => record("Close")).toThrow(/implementation/);
  record("Submit action");
  record("Return action");
  expect(() => record("Implemented")).toThrow(/Submit/);
  record("Submit action");
  record("Implemented");
  expect(row().next).toBe("Remeasure");
  expect(() => record("Close")).toThrow(/current/);
  record("Monitor", { due: "2027-04-30" });
  expect(row().due).toBe("2027-04-30");
  const original = result("second", end, 84, 105);
  const second = attach(original);
  record("Accept", { link: second });
  expect(row().trend).toMatch(/^\+8 percentage points/);
  expect(row().measurement).toContain("80% · Target met");
  record("Close");
  const decision = row().decision;
  expect(decision?.basis).toEqual([first, second]);
  original.replacement = "third";
  expect(row().revisit).toBe(true);
  const correction = result("third", end, 83, 105);
  const third = attach(correction);
  record("Accept", { link: third });
  expect(row().decision).toEqual(decision);
  expect(row().next).toBe("Revisit decision");
  expect(row().measurement).toContain("79.05%");
  expect(reaches(correction.measure!, 79.05)).toBe(false);
  expect(rate(correction.measure!, 79.05)).toContain("<0.005");
  expect(() => record("Close")).toThrow(/below target/);
  expect(trend(original.measure!, { ...correction.measure!, method: "First attempt" })).toMatch(
    /No trend/,
  );
  expect(trend(original.measure!, { ...correction.measure!, eligible: 0 })).toMatch(
    /Missing denominator/,
  );
});
it("keeps documentary closure independent of scores and flags expired minutes", () => {
  const { row, record, attach } = review("CAL");
  record("Accept", { link: attach(result("great", end, 100, 100)) });
  expect(row().missing).toEqual(["Document"]);
  expect(() => record("Close")).toThrow(/current/);
  const doc = {
    checkpoint: end,
    access: "Committee",
    source: "Document",
    reference: "CAL/2026",
    expires: end,
    edition: "3",
  };
  expect(() => record("Link", { ...doc, reference: "https://example.edu/?token=private" })).toThrow(
    /permanent/,
  );
  const link = record("Link", doc);
  record("Accept", { link });
  record("Close");
  expect(row().next).toBe("Closed");
  expect(row("2027-01-01").revisit).toBe(true);
});
it("distinguishes mapped courses, assessment, suppression and incompatible measures", () => {
  const { record, row, attach } = review();
  for (const mapping of ["A", "B", "C"]) {
    record("Map", { mapping, edition: "A", coverage: "Taught" });
    if (mapping !== "C") record("Map", { mapping, edition: "A", coverage: "Assessed" });
  }
  for (const issue of ["Suppressed", "Incompatible"] as const) {
    const link = attach({ ...result(issue, end, 0, 0), issue, measure: undefined });
    expect(() => record("Accept", { link })).toThrow(/compatible/);
  }
  expect(row().coverage).toBe("3 mapped · 3 taught · 2 assessed · 1 suppressed");
  expect(row().gaps).toEqual(["Suppressed", "Incompatible"]);
  expect(row().measurement).toBe("");
  const id = attach(result("a", end, 82, 100));
  record("Accept", { link: id });
  const other = attach(result("b", end, 83, 100));
  expect(() => record("Accept", { link: other })).toThrow(/prior measurement/);
  expect(() => record("Link", { source: "b", checkpoint: baseline, access: "External" })).toThrow(
    /period/,
  );
});
it("rejects malformed hierarchies, unknown crosswalks and invalid calendar windows", () => {
  const invalid = previewFramework(
    frameworkTemplate +
      "\nDATA\t\tCopy\tDocument\nA\tB\tOne\tDocument\nB\tA\tTwo\tDocument\nD\tZ\tThree\tOther\tQ",
    [],
  );
  expect(invalid.errors.join(" ")).toMatch(
    /Duplicate.*evidence types.*Unknown previous.*Circular.*Missing parent/,
  );
  for (const checkpoints of [end + "," + baseline, "2025-02-29", "2027-01-01"])
    expect(() => definition({ ...settings, checkpoints }, receipt, frameworkTemplate)).toThrow();
});
