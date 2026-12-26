import { expect, it } from "vitest";
import { durationEntry, durationSeconds } from "./duration-entry";
it("distinguishes inherited, zero, minutes and exact grace intervals", () => {
  expect(durationSeconds("")).toBeNull();
  expect(durationSeconds("0")).toBe(0);
  expect(durationSeconds("120")).toBe(7200);
  expect(durationSeconds("0:30")).toBe(30);
  for (const value of [null, 0, 1, 59, 60, 61, 3601, 7388])
    expect(durationSeconds(durationEntry(value))).toBe(value);
});
it.each(["-1", "0:60", "3:4", "1.5", "2min", "3:00:00", "999999999999999999"])(
  "rejects ambiguous or invalid entry %s",
  (value) => {
    expect(durationSeconds(value)).toBeNaN();
  },
);
