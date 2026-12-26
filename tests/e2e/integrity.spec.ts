import { readFile } from "node:fs/promises";
import { test, expect } from "@playwright/test";
import { activeExam } from "./active-exam";
test("faculty review a submission and approve a deliberately limited disclosure", async ({
  page,
  request,
}, info) => {
  const { student, learnerAction } = await activeExam(page, request, info.parallelIndex);
  await learnerAction.click();
  await student.getByText("George Washington", { exact: true }).click();
  await student.getByTestId("submit-attempt-button").click();
  await expect(student.getByTestId("delivery-state")).toHaveText("submitted");
  await page.getByTestId("nav-link-roster").click();
  await page.getByRole("button", { name: "Integrity review" }).click();
  const desk = page.getByRole("dialog", { name: "Integrity review" });
  const press = (name: string) =>
    desk.getByRole("button", { name, exact: true }).click({ timeout: 6000 });
  await expect(desk.getByText("Institutional retention")).toBeAttached();
  if (await desk.getByText("Administrator setup required before intake.").isVisible()) {
    await desk.getByLabel("Days to retain").fill("90");
    await press("Save retention");
  }
  await expect(async () => {
    await press("Refresh");
    await expect(desk.getByText(/^1 submission/)).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 25000 });
  await desk.locator('select[name="first"]').selectOption({ index: 1 }, { timeout: 4000 });
  await press("Inspect evidence");
  await expect(desk.getByText("Evidence preview")).toBeVisible();
  await desk.getByLabel("Internal rationale").fill("Internal observations only");
  await press("Open case");
  const next = async (action: string, label: string, stage: string) => {
    await desk
      .getByRole("combobox", { name: "Next action" })
      .selectOption(action, { timeout: 5000 });
    if (action === "decide")
      await desk.getByRole("combobox", { name: "Disposition" }).selectOption("No concern");
    if (action === "decide" || action === "approve") await desk.getByRole("checkbox").check();
    await desk.getByLabel("Internal rationale").fill("Internal observations only");
    await press(label);
    await expect(desk.getByText(stage, { exact: false }).first()).toBeVisible();
  };
  await next("triage", "Begin triage", "Triage · Submission");
  await next("review", "Begin review", "Under review · Submission");
  await next("decide", "Record decision", "Closed · Submission");
  await expect(desk.getByRole("button", { name: "Download approved copy" })).toHaveCount(0);
  await next("approve", "Approve disclosure", "Download approved copy");
  const file = page.waitForEvent("download");
  await press("Download approved copy");
  const text = await readFile(await (await file).path(), "utf8");
  expect(text).toContain("No concern");
  expect(text).not.toMatch(/Internal observations|George Washington|Morgan Lee|attempt_/);
  await page.setViewportSize({ width: 375, height: 780 });
  await expect.poll(() => desk.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
});
