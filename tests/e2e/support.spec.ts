import { test, expect } from "@playwright/test";
import { activeExam } from "./active-exam";
import { readFileSync } from "node:fs";

test("offline help leaves the timed response intact and opens a private desk conversation", async ({
  page,
  request,
}, { parallelIndex }) => {
  const { student, learnerAction, assignmentTitle } = await activeExam(
    page,
    request,
    parallelIndex,
    12,
    1800,
  );
  await learnerAction.click();
  await expect(student.getByTestId("delivery-state")).toHaveText("active");
  await student.getByText("Thomas Jefferson", { exact: true }).click();
  const response = student.getByRole("radio", { name: /Thomas Jefferson/ });
  const timer = student.getByRole("timer");
  await expect(timer).toBeVisible();
  const left = await timer.innerText();
  await student.setViewportSize({ width: 420, height: 720 });
  const help = student.getByRole("button", { name: "Request help" });
  await student.context().setOffline(true);
  await help.press("Enter");
  await expect(student.getByText(/Saved on this device only/)).toBeVisible();
  await expect(response).toBeChecked();
  await student.context().setOffline(false);
  await help.press("Enter");
  const receipt = student.getByRole("button", { name: /Case [A-F0-9]{12}/ });
  await expect(receipt).toBeFocused();
  const ref = (await receipt.innerText()).split(" ")[1];
  await receipt.press("Enter");
  const dialog = student.getByRole("dialog", { name: "Exam help" });
  await expect(dialog).toContainText("Received · " + ref);
  await student.keyboard.press("Escape");
  await expect(receipt).toBeFocused();
  await expect(response).toBeChecked();
  await expect(timer).not.toHaveText(left);
  await page.goto("/support");
  await page.getByPlaceholder("Student, case or team").fill(ref);
  const row = page.locator(".desk-row").filter({ hasText: ref });
  await expect(row).toContainText(assignmentTitle);
  await row.click();
  await expect(page.getByText("Last confirmed save")).toBeVisible();
  await page.getByRole("combobox", { name: "Action", exact: true }).selectOption("note");
  await page.getByLabel("Private context").fill("Private device note");
  await page.getByRole("button", { name: "Save note" }).click();
  await expect(page.getByText("Private device note", { exact: true })).toBeVisible();
  await page.getByLabel("Student-visible message").fill("A supervisor is on the way.");
  await page.getByRole("button", { name: "Send reply" }).click();
  await expect(page.getByText("A supervisor is on the way.")).toBeVisible();
  await receipt.press("Enter");
  await expect(dialog).toContainText("A supervisor is on the way.");
  await expect(dialog).not.toContainText("Private device note");
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download redacted bundle" }).click();
  const bundle = readFileSync(await (await pending).path(), "utf8");
  expect(bundle).toContain(ref);
  expect(bundle).not.toMatch(
    /Private device note|Morgan Lee|Thomas Jefferson|supervisor is on the way/,
  );
  await dialog.getByRole("button", { name: "Close" }).press("Enter");
  await expect(response).toBeChecked();
  await expect(timer).toContainText(/29:/);
  await student.setViewportSize({ width: 1280, height: 800 });
  for (let i = 2; i <= 12; i++) {
    await student.getByTestId("next-item-button").click();
    await expect(student.getByTestId("current-item-position")).toHaveText(
      "Question " + i + " of 12",
    );
  }
  await student.getByTestId("submit-attempt-button").click();
  await expect(student.getByTestId("delivery-state")).toHaveText("submitted");
  await student.getByRole("button", { name: /Get help|Case [A-F0-9]{12}/ }).click();
  await expect(dialog).toContainText("Received · " + ref);
  await dialog.getByRole("button", { name: "Send request" }).click();
  await expect(dialog.getByRole("status")).toContainText("Request received");
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.locator("dl")).toContainText("Submitted");
  await expect(page.locator("dl")).not.toContainText("Unconfirmed");
});
test("supervisor practices a partial recovery with guidance and records completion", async ({
  page,
}) => {
  await page.goto("/support");
  await page.getByRole("button", { name: "Practice", exact: true }).click();
  await page.getByRole("combobox", { name: "Role", exact: true }).selectOption("Supervisor");
  await page.getByRole("button", { name: "Start practice" }).click();
  await page.getByText("The students’ answers").click();
  await expect(page.getByText(/Try again/)).toBeVisible();
  for (const name of [/Room connectivity/, /Keep that case/, /Check the intervention/])
    await page.getByRole("button", { name }).click();
  const pending = page.waitForEvent("download");
  await page.getByText("Save completion").click();
  expect(readFileSync(await (await pending).path(), "utf8")).toMatch(
    /Supervisor.+seconds.+Guidance used: 1/,
  );
});
