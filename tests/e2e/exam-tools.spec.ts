import { test, expect, type Page } from "@playwright/test";
import { activeExam } from "./active-exam";
test.describe.configure({ mode: "default" });
test.use({ hasTouch: true });
function observeResponses(s: Page) {
  const states: unknown[] = [];
  s.on("request", (r) => {
    if (!r.url().includes("/events") || r.method() !== "POST") return;
    const event = r.postDataJSON();
    if (event.type === "response.changed" && event.payload.responseKey === "item-1")
      states.push(event.payload.responseState.itemState.responses);
  });
  return states;
}
test("a timed control attempt without marks records only the selected response", async ({
  page,
  request,
}, { parallelIndex }) => {
  const { student: s, learnerAction } = await activeExam(page, request, parallelIndex, 12, 3600);
  const states = observeResponses(s);
  await learnerAction.click();
  await s.getByRole("radio", { name: /George Washington/ }).check();
  await expect(s.locator(".exam-counts summary")).toContainText(
    "1 answered · 11 unanswered · 0 flagged · 0 crossed out",
  );
  await s.getByTestId("submit-attempt-button").click();
  await expect(s.getByTestId("delivery-state")).toHaveText("submitted");
  expect(states.at(-1)).toEqual({ RESPONSE: "A" });
  await s.getByRole("button", { name: "View results" }).click();
  await expect(s.getByTestId("latest-submitted-score")).toHaveText("1 / 12", { timeout: 45000 });
});

test("private question work survives interruption without changing a selected answer", async ({
  page,
  request,
}, { parallelIndex }) => {
  const { student: s, learnerAction } = await activeExam(
    page,
    request,
    parallelIndex,
    12,
    3600,
    false,
    async (p) => {
      await p.getByText("Exam tools", { exact: true }).click();
      await p.getByLabel("Private notes").selectOption("1");
      await p.getByLabel("Calculator").selectOption("1");
      await p.getByLabel("Reference sheet").selectOption("1");
      await p.getByLabel("Sheet title").fill("Formula sheet");
      await p.getByLabel("Revision", { exact: true }).fill("3");
      await p.getByLabel("Text in reading order").fill("Area = width × height");
    },
  );
  const traffic: string[] = [];
  s.on("request", (r) => traffic.push(r.postData() ?? ""));
  const check = s
    .locator("article")
    .filter({ has: learnerAction })
    .getByRole("button", { name: "Check this device" });
  await check.click();
  await s.getByRole("dialog", { name: "Device check" }).getByText("Start practice").press("Enter");
  await expect(s.getByTestId("attempt-id")).toHaveText(/^practice_/);
  await s.getByRole("button", { name: "Tools", exact: true }).press("Enter");
  await expect(s.getByText("Practice sheet · 1")).toBeVisible();
  await expect(s.locator("body")).not.toContainText("Area = width");
  await s.getByLabel("Private notes for this question").fill("PRIVATE-8439");
  await s.getByRole("radio", { name: /Circle/ }).press("Space");
  await s.getByTestId("next-item-button").click();
  s.once("dialog", (d) => d.accept());
  await s.getByTestId("submit-attempt-button").click();
  await expect(s.getByText(/Practice receipt/)).toBeVisible();
  await s.getByText("Return home").click();
  const states = observeResponses(s);
  await learnerAction.click();
  const answer = s.getByRole("radio", { name: /George Washington/ });
  await answer.check();
  const tools = s.getByRole("button", { name: "Tools", exact: true });
  await s.getByRole("button", { name: "Flag", exact: true }).press("Enter");
  await tools.press("Enter");
  await s.getByText("Cross out choices", { exact: true }).press("Enter");
  await s.getByRole("button", { name: /Cross out .*George Washington/ }).click();
  await expect(answer).toBeChecked();
  await s.getByRole("button", { name: "Undo mark" }).click();
  await s.getByRole("button", { name: /Cross out .*Thomas Jefferson/ }).click();
  await s.getByRole("button", { name: /Cross out .*James Madison/ }).click();
  await expect(s.locator("[data-crossed]")).toHaveCount(2);
  await s.getByLabel("Highlight sentence").selectOption({ index: 1 });
  await expect(s.getByLabel("Private notes for this question")).toHaveValue("");
  await s.getByLabel("Private notes for this question").fill("PRIVATE-8439");
  await s.getByText("Calculator", { exact: true }).press("Enter");
  await s.getByLabel("Left value").fill("7");
  await s.getByLabel("Right value").fill("5");
  await expect(s.locator(".calculator-grid output")).toHaveText("12");
  await expect(s.getByRole("timer")).toBeVisible();
  await s.getByText("Formula sheet · 3").press("Enter");
  await expect(s.getByText("Area = width × height")).toBeVisible();
  await s.keyboard.press("Escape");
  await expect(tools).toBeFocused();
  await expect(s.locator(".exam-counts summary")).toHaveText(
    "1 answered · 11 unanswered · 1 flagged · 2 crossed out",
  );
  await s.getByTestId("next-item-button").click();
  await expect(s.getByTestId("current-item-position")).toHaveText("Question 2 of 12");
  await tools.click();
  await expect(s.getByLabel("Private notes for this question")).toHaveValue("");
  await s.locator(".exam-counts summary").click();
  await s.getByRole("button", { name: "Go to flagged question 1" }).click();
  await expect(answer).toBeChecked();
  await s.reload();
  await expect(answer).toBeChecked();
  await expect(s.locator("[data-crossed]")).toHaveCount(2);
  await expect.poll(() => s.evaluate(() => CSS.highlights.get("exam-mark")?.size)).toBe(1);
  await s.setViewportSize({ width: 390, height: 844 });
  await s.emulateMedia({ forcedColors: "active" });
  await s.context().setOffline(true);
  await tools.tap();
  await expect(s.getByLabel("Private notes for this question")).toHaveValue("PRIVATE-8439");
  await expect(s.getByRole("button", { name: "Flagged", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(await s.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await s.context().setOffline(false);
  s.once("dialog", (d) => d.accept());
  await s.getByTestId("submit-attempt-button").click();
  await expect(s.getByTestId("delivery-state")).toHaveText("submitted");
  await expect
    .poll(() =>
      s.evaluate(() => Object.keys(sessionStorage).some((k) => k.startsWith("qflow.work."))),
    )
    .toBe(false);
  await s.getByRole("button", { name: "View results" }).click();
  await expect(s.getByTestId("latest-submitted-score")).toHaveText("1 / 12", { timeout: 45000 });
  expect(states.at(-1)).toEqual({ RESPONSE: "A" });
  expect(traffic.join("")).not.toContain("PRIVATE-8439");
  await expect(s.locator("body")).not.toContainText("PRIVATE-8439");
});
