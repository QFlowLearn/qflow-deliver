import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, test } from "@playwright/test";
import { activeExam } from "./active-exam";

test("questions 43–47 survive a network outage and contribute to the final score", async ({
  page,
  request,
}, info) => {
  const { student, learnerAction } = await activeExam(page, request, info.parallelIndex, 47);
  await learnerAction.click();
  await student.getByTestId("item-progress-step").nth(41).click();
  const position = student.getByTestId("current-item-position");
  const next = student.getByTestId("next-item-button");
  const answer = student.getByText("George Washington", { exact: true });
  await expect(position).toHaveText("Question 42 of 47");
  await answer.click();
  await next.click();
  await expect(position).toHaveText("Question 43 of 47");
  await student.getByText("Save and recovery", { exact: true }).click();
  await expect(student.getByText(/Available offline with Next/)).toContainText("44, 45, 46, 47");
  await student.context().setOffline(true);
  await expect(student.getByTestId("connection-update")).toContainText("Offline");
  for (let i = 43; i <= 47; i++) {
    await expect(position).toHaveText("Question " + i + " of 47");
    await answer.click();
    if (i < 47) await next.click();
  }
  await expect(student.getByTestId("local-questions")).toContainText("43, 44, 45, 46, 47");
  await student.context().setOffline(false);
  await expect(student.getByTestId("pending-event-count")).toHaveText("0", { timeout: 20000 });
  await expect(student.getByTestId("local-questions")).toHaveCount(0);
  await expect(student.getByTestId("connection-update")).toContainText("Server confirmed");
  await expect(student.getByText(/Server checkpoints/)).toContainText("42, 43, 44, 45, 46, 47");
  await student.getByTestId("submit-attempt-button").click();
  await expect(student.getByTestId("delivery-state")).toHaveText("submitted");
  await student.getByRole("button", { name: "View results" }).click();
  await expect(student.getByTestId("latest-submitted-score")).toHaveText("6 / 47", {
    timeout: 45000,
  });
});

test("full recovery storage warns before leaving without blocking online saves", async ({
  page,
  request,
}, info) => {
  const { student, learnerAction } = await activeExam(page, request, info.parallelIndex);
  await student.evaluate(() => {
    for (let size = 1024 * 1024; size; size = Math.floor(size / 2)) {
      try {
        while (true) localStorage.setItem("quota" + localStorage.length, "x".repeat(size));
      } catch (e) {
        if (!(e instanceof DOMException && e.name === "QuotaExceededError")) throw e;
      }
    }
  });
  await learnerAction.click();
  await expect(student.getByText(/Recovery storage unavailable/)).toBeVisible();
  await student.getByText("George Washington", { exact: true }).click();
  await expect(student.getByTestId("student-sync-status")).toContainText(/confirmed/i);
  student.once("dialog", (dialog) => dialog.dismiss());
  await student.getByTestId("session-home-button").click();
  await expect(student).toHaveURL(/session$/);
});

test("replacement restores the confirmed answer and receipt and rejects edits from the old device", async ({
  page,
  browser,
  request,
}, info) => {
  const { student: initial, assignmentId } = await activeExam(page, request, info.parallelIndex);
  await initial.close();
  const student = await browser.newPage({ storageState: await page.context().storageState() });
  await student.goto("/");
  await student.getByTestId("student-assessment-action-" + assignmentId).click();
  await student.getByText("George Washington", { exact: true }).click();
  await student.getByText("Save and recovery", { exact: true }).click();
  const save = student.getByText(/Last confirmed save/);
  await expect(save).toContainText("rcpt");
  const receipt = (await save.innerText()).split(" · ")[1];
  await student.context().setOffline(true);
  await student.getByText("John Adams", { exact: true }).click();
  await expect(student.getByTestId("local-questions")).toContainText("Questions 1");
  const replacement = await browser.newPage();
  try {
    await replacement.goto("/");
    await replacement.getByTestId("password-login-button").click();
    await replacement.getByTestId("institutional-login-button").click();
    const resume = replacement.getByTestId("student-assessment-action-" + assignmentId);
    await resume.click();
    const code = await replacement.getByTestId("replacement-workstation-code").innerText();
    await page.getByTestId("nav-link-roster").click();
    await page.getByRole("button", { name: "Supervise exam" }).click();
    const desk = page.getByRole("dialog", { name: "Exam supervision" });
    const press = async (name: string) =>
      desk.getByRole("button", { name, exact: true }).press("Enter");
    await desk.getByText("Receipts", { exact: true }).click();
    await expect(desk).toContainText(receipt);
    await press("Morgan Lee");
    await press("Transfer workstation");
    await desk.getByLabel("Replacement workstation code").fill(code);
    await desk.getByRole("checkbox", { name: /verified/ }).check();
    await desk.getByLabel("Reason").fill("Screen failed");
    await press("Preview");
    await press("Authorize transfer");
    await expect(desk).toContainText("1 applied");
    await resume.click();
    await expect(replacement.getByText(/Workstation changed/)).toBeVisible();
    await expect(replacement.getByRole("radio", { name: /George Washington/ })).toBeChecked();
    await replacement.getByText("Save and recovery", { exact: true }).click();
    await expect(replacement.getByText(/Last confirmed save/)).toContainText(receipt);
    await student.context().setOffline(false);
    await expect(student.locator("body")).toContainText(
      /no longer current|another workstation|another tab/i,
    );
    await replacement.reload();
    await expect(replacement.getByRole("radio", { name: /George Washington/ })).toBeChecked();
    await replacement.getByText("James Madison", { exact: true }).click();
    await expect(replacement.getByText(/Last confirmed save/)).not.toContainText(receipt);
    await replacement.reload();
    await expect(replacement.getByRole("radio", { name: /James Madison/ })).toBeChecked();
  } finally {
    await replacement.close();
    await student.close();
  }
});

test("restarting Chromium restores a pending response and the same final receipt", async ({
  request,
  baseURL,
}, info) => {
  const profile = await mkdtemp(join(tmpdir(), "deliver-restart-"));
  const start = () => chromium.launchPersistentContext(profile, { baseURL });
  let context = await start();
  try {
    const page = await context.newPage();
    const { student, learnerAction } = await activeExam(page, request, info.parallelIndex);
    await learnerAction.click();
    const answer = student.getByRole("radio", { name: /George Washington/ });
    await expect(answer).toBeVisible();
    const url = student.url();
    await context.setOffline(true);
    await answer.check();
    await expect(student.getByTestId("local-questions")).toContainText(
      "Questions 1 awaiting confirmation",
    );
    await student.close();
    await context.close();
    context = await start();
    const recovered = await context.newPage();
    await recovered.goto(url);
    await expect(recovered.getByRole("radio", { name: /George Washington/ })).toBeChecked();
    await expect(recovered.getByTestId("pending-event-count")).toHaveText("0");
    await recovered.getByTestId("submit-attempt-button").click();
    await expect(recovered.getByTestId("submission-state")).toHaveText("confirmed");
    const receipt = await recovered.locator("details code").first().textContent();
    expect(receipt).toBeTruthy();
    await recovered.close();
    await context.close();
    context = await start();
    const result = await context.newPage();
    await result.goto(url);
    await expect(result.getByTestId("submission-state")).toHaveText("confirmed");
    await expect(result.locator("details code").first()).toHaveText(receipt!);
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test("outage past a real deadline keeps late responses visible for supervised review", async ({
  page,
  request,
  context,
}, info) => {
  const { student, learnerAction } = await activeExam(page, request, info.parallelIndex, 12, 10);
  await learnerAction.click();
  const answer = student.getByRole("radio", { name: /George Washington/ });
  await expect(answer).toBeVisible();
  await context.setOffline(true);
  await answer.check();
  await expect(student.getByTestId("local-questions")).toContainText("Questions 1");
  await expect(student.getByTestId("submission-state")).toHaveText("pending", { timeout: 20000 });
  await context.setOffline(false);
  await expect(student.getByText(/Questions 1 require staff review/)).toBeVisible({
    timeout: 15000,
  });
  await expect(student.getByText(/^Deadline ·/)).toBeVisible();
  await page.getByTestId("nav-link-roster").click();
  await page.getByRole("button", { name: "Supervise exam" }).click();
  await expect(page.getByRole("dialog", { name: "Exam supervision" })).toContainText(
    "Late work for review",
  );
});
