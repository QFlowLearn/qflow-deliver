import { describe, expect, it } from "vitest";
import { checkTime, checkCapacity } from "./continuation";
import { deviceStatus, reconcile, type DeviceRow } from "@harbor/attempt-protocol";

const issued = "2026-01-10T09:00:00Z";
const start = Date.parse(issued);
const permit = {
  issued,
  device: "laptop",
  actor: "lead",
  at: issued,
  version: "b",
  recovery: "Call lead",
  revision: "2",
  expires: "2026-01-10T11:00:00Z",
  minutes: 40,
};
const minute = 60000;
describe("continuation limits", () => {
  it("enforces both the disconnected interval and the individual's stop time", () => {
    const contact = start + 20 * minute;
    expect(checkTime(permit, contact, contact + 40 * minute - 1)).toBe("");
    expect(checkTime(permit, contact, contact + 40 * minute)).toMatch(/limit/);
    expect(checkTime(permit, start + 115 * minute, start + 120 * minute)).toMatch(/ended/);
    expect(
      checkTime(
        { ...permit, expires: "2026-01-10T12:00:00Z" },
        start + 115 * minute,
        start + 120 * minute,
      ),
    ).toBe("");
  });
  it("rejects unverified clocks, contact before release and malformed grants", () => {
    for (const last of [NaN, 0, start - 1, start + 6000])
      expect(checkTime(permit, last, start)).toMatch(/verified/);
    expect(checkTime({ ...permit, minutes: NaN }, start, start)).not.toBe("");
    expect(checkTime({ ...permit, expires: "" }, start, start)).not.toBe("");
  });
  it("reserves room for journal writes beyond the verified package", () => {
    const mb = 1024 * 1024;
    for (const space of [NaN, 0, 16 * mb, 19 * mb - 1])
      expect(() => checkCapacity(space, mb)).toThrow(/space/);
    expect(() => checkCapacity(19 * mb, mb)).not.toThrow();
  });
});
const row: DeviceRow = {
  learner: "learner",
  name: "A",
  room: "1",
  attempt: "abc",
  prepared: issued,
  device: "d",
  expires: permit.expires,
  revision: "2",
  seen: issued,
  receipt: null,
  confirmed: null,
  result: null,
  mark: null,
  exception: null,
  note: null,
  duration: null,
  automatic: 0,
};
it("does not imply readiness after expiry or a policy change", () => {
  expect(deviceStatus(row, "2", start)).toContain("Prepared");
  expect(deviceStatus(row, "1", start)).toContain("Check");
  expect(deviceStatus(row, "2", Date.parse(permit.expires))).toContain("Check");
});
it("requires review for automatic collection and never counts duplicate receipts twice", () => {
  const automatic = { ...row, receipt: "original", result: "score", automatic: 1 };
  expect(reconcile([automatic])).toMatchObject({ confirmed: 1, outstanding: [automatic] });
  const resolved = { ...automatic, exception: "Resolved by review" };
  expect(reconcile([resolved])).toEqual({ confirmed: 1, graded: 1, outstanding: [] });
  expect(reconcile([resolved, { ...resolved, learner: "b" }]).outstanding).toHaveLength(1);
  const absent = { ...row, mark: "Absent", attempt: null, prepared: null };
  expect(reconcile([absent, { ...row, mark: "Absent" }]).outstanding).toHaveLength(1);
});
it("keeps the ten missing devices separate from twenty accepted submissions awaiting grades", () => {
  const rows = Array.from({ length: 1000 }, (_, i) => ({
    ...row,
    learner: "l" + (i + 1),
    attempt: "a" + i,
    device: "d" + i,
    receipt: i < 990 ? "r" + i : null,
    result: i < 970 ? "g" + i : null,
  }));
  const close = reconcile(rows);
  expect(close).toMatchObject({ confirmed: 990, graded: 970 });
  expect(close.outstanding.map((r) => r.learner)).toEqual([
    "l991",
    "l992",
    "l993",
    "l994",
    "l995",
    "l996",
    "l997",
    "l998",
    "l999",
    "l1000",
  ]);
  expect(deviceStatus(rows[989])).toContain("grading pending");
  const returned = rows.map((r) => ({ ...r, receipt: r.receipt ?? "late-" + r.attempt }));
  expect(reconcile(returned)).toEqual({ confirmed: 1000, graded: 970, outstanding: [] });
  expect(
    reconcile(returned.map((r) => ({ ...r, result: r.result ?? "grade-" + r.attempt }))),
  ).toEqual({ confirmed: 1000, graded: 1000, outstanding: [] });
});
