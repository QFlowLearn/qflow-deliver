import { test, expect } from "@playwright/test";
import { activeExam } from "./active-exam";

test("supervisor recovers a stale view, assists a student and changes their running clock", async ({
  page,
  browser,
  request,
}, { parallelIndex }) => {
  const { student: initial, assignmentId } = await activeExam(page, request, parallelIndex);
  await initial.close();
  const student = await browser.newPage();
  await student.goto("/");
  await student.getByTestId("password-login-button").click();
  await student.getByTestId("institutional-login-button").click();
  await student.getByTestId("student-assessment-action-" + assignmentId).click();
  await expect(student.getByTestId("delivery-state")).toHaveText("active");
  await student.getByText("Thomas Jefferson", { exact: true }).click();
  await student.getByRole("button", { name: "Request help" }).press("Enter");
  await expect(student.getByText("Help · Sent")).toBeVisible();
  await page.getByTestId("nav-link-roster").click();
  await page.getByRole("button", { name: "Supervise exam" }).click();
  const desk = page.getByRole("dialog", { name: "Exam supervision" });
  const press = async (name: string) =>
    desk.getByRole("button", { name, exact: true }).press("Enter");
  await expect(desk).toContainText("Open incident");
  await press("Morgan Lee");
  await page.context().setOffline(true);
  await expect(desk).toContainText("Stale data");
  await expect(desk.getByText("Administration record")).toBeDisabled();
  await page.context().setOffline(false);
  await expect(desk).toContainText("Live · Last refresh");
  await expect(desk.getByRole("combobox", { name: "Student", exact: true })).not.toHaveValue("");
  await press("Incidents (1)");
  await press("Acknowledge");
  await expect(student.getByText("Help · Acknowledged")).toBeVisible({ timeout: 12000 });
  await desk.getByLabel("Resolution").fill("Private note for supervisor");
  await press("Resolve");
  await expect(student.getByText("Help · Resolved")).toBeVisible({ timeout: 12000 });
  async function act(action: string) {
    await press("Take action");
    await desk.getByRole("combobox", { name: "Action", exact: true }).selectOption(action);
    if (action === "Announce") await desk.getByLabel("Message").fill("Please continue working");
    await desk.getByLabel("Reason").fill("Testing center interruption");
    await press("Preview");
    await expect(desk).toContainText("1 eligible of 1");
    await press("Authorize " + action.toLowerCase());
    await expect(desk).toContainText("1 applied");
  }
  await act("Extend");
  await expect(student.getByRole("timer")).toContainText(/3[34]:/, { timeout: 12000 });
  await expect(student.getByRole("timer")).toHaveAttribute("aria-live", "off");
  await expect(
    student.getByRole("status").filter({ hasText: "Revised exam deadline" }),
  ).toBeVisible({ timeout: 12000 });
  const deadline = await student
    .locator('aside[aria-label="Save and recovery"] time')
    .getAttribute("datetime");
  expect(deadline).toBeTruthy();
  await press("Attendance");
  await expect(desk.locator('time[datetime="' + deadline + '"]').first()).toBeAttached();
  await act("Pause");
  await expect(student.getByRole("dialog", { name: "Exam paused" })).toBeVisible({
    timeout: 12000,
  });
  await act("Resume");
  await expect(student.getByRole("dialog", { name: "Exam paused" })).not.toBeVisible({
    timeout: 12000,
  });
  await expect(student.getByRole("radio", { name: /Thomas Jefferson/ })).toBeChecked();
  await act("Announce");
  await expect(student.getByText("Please continue working")).toBeVisible({ timeout: 12000 });
  const opened = page.waitForEvent("popup");
  await press("Administration record");
  const record = await opened;
  await expect(record.getByRole("cell", { name: "Student help", exact: true })).toHaveCount(1);
  await expect(record.locator("body")).not.toContainText(
    /Private note|Thomas Jefferson|Testing center interruption|score|grade/i,
  );
  await expect(record.getByRole("table", { name: "Interventions" })).toContainText("Extend");
  await record.close();
  await student.close();
});
