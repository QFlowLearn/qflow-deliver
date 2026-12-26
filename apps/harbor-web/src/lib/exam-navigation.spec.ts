import { expect, it } from "vitest";
import { examHref } from "./exam-navigation";
const from = "https://example.org/assessments?exam=one&assessmentVersionId=v1&lang=en#exam-review";
it("carries exam selection between tasks without inheriting the publication filter or panel", () => {
  expect(examHref(from, "/roster")).toBe("/roster?exam=one&lang=en");
  expect(examHref(from, "/analytics", "a/b & c")).toBe("/analytics?exam=a%2Fb+%26+c&lang=en");
});
it("keeps student and institution pages independent of the selected exam", () => {
  for (const path of ["/session", "/", "/lms", "/results-ops"])
    expect(examHref(from, path, "two")).toBe(path + "?lang=en");
});
it("preserves unrelated fragments and direct publication links", () => {
  expect(examHref(from.replace("#exam-review", "#top"), "/assessments", "two")).toBe(
    "/assessments?exam=two&assessmentVersionId=v1&lang=en#top",
  );
});

it("keeps the current review task while assigning the initial exam and switching exams", () => {
  expect(examHref("https://example.org/analytics#exam-review", "/analytics", "one")).toBe(
    "/analytics?exam=one#exam-review",
  );
  expect(examHref("https://example.org/analytics?exam=one#exam-report", "/analytics", "two")).toBe(
    "/analytics?exam=two#exam-report",
  );
});
