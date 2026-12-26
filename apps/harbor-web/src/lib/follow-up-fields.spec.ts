import { it, expect } from "vitest";
import { decisionFields } from "./follow-up-fields";
it("asks for evidence and a deadline when assigning a check, without a change reason", () => {
  expect(decisionFields("Release", true)).toEqual({
    needsCheck: true,
    needsDate: true,
    needsReason: false,
    needsNext: false,
  });
});
it.each(["Withdraw", "Waive"])(
  "%s requires a reason even if there is no longer an eligible check",
  (action) => {
    expect(decisionFields(action, true, { status: "Open" })).toEqual({
      needsCheck: false,
      needsDate: false,
      needsReason: true,
      needsNext: false,
    });
  },
);
it("asks for a next step on an unsuccessful observation and a reason when revising a decision", () => {
  expect(decisionFields("Needs another attempt", false, { status: "Open" })).toEqual({
    needsCheck: false,
    needsDate: true,
    needsReason: false,
    needsNext: true,
  });
  expect(decisionFields("Verified", false, { status: "Deferred" })).toEqual({
    needsCheck: false,
    needsDate: false,
    needsReason: true,
    needsNext: false,
  });
});
