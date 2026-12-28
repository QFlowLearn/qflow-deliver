import { expect, test } from "@playwright/test";
import { seedRecoveryExam, tenantId, password, api, adminHeaders } from "./lab-recovery-fixture";
import { signInOutageStaff } from "./lab-outage-helpers";
test("team discussion withholds answers until release and supports keyboard confirmation", async ({
  page,
  request,
  browser,
}) => {
  test.setTimeout(75000);
  const exam = await seedRecoveryExam(request, undefined, true);
  const learnerId = await signInOutageStaff(request, page.request);
  const grant = await request.put(api + "/internal/staff/grants/" + crypto.randomUUID(), {
    headers: adminHeaders,
    data: { tenantId, learnerId, role: "scorer", assignmentId: exam.assignmentId },
  });
  expect(grant.ok(), await grant.text()).toBeTruthy();
  page.setDefaultTimeout(8000);
  await page.goto("/assessments");
  await page.getByTestId("assessment-card-" + exam.assignmentId).click();
  await page.getByTestId("nav-link-analytics").click();
  await page.getByRole("link", { name: "Teams", exact: true }).click({ timeout: 8000 });
  await page.getByLabel("Team for Recovery candidate").fill("Lab A");
  await page.getByLabel("Recorder Recovery candidate").check();
  await page.getByRole("button", { name: "Confirm roster" }).click();
  const open = page.getByRole("button", { name: "Open discussion" });
  await expect(open).toBeDisabled();
  const student = await browser.newPage();
  student.setDefaultTimeout(9000);
  try {
    const login = await student.request.post("http://127.0.0.1:4175/api/auth/password/login", {
      data: { tenantId, usernameOrEmail: exam.username, password },
    });
    expect(login.status()).toBe(200);
    await student.goto("http://127.0.0.1:4175/");
    await student.getByTestId("student-assessment-action-" + exam.assignmentId).click();
    await student.getByText("Membrane", { exact: true }).first().click({ timeout: 8000 });
    await student.getByTestId("submit-attempt-button").click();
    await student.getByRole("button", { name: "View results" }).click();
    const discussion = student.getByRole("region", { name: "Team discussion" });
    await expect(discussion).toContainText("Waiting for your instructor", { timeout: 12000 });
    expect(await student.locator("body").ariaSnapshot()).not.toMatch(
      /Nucleus|correct answer|Membrane/i,
    );
    await page
      .getByRole("region", { name: "Team readiness" })
      .getByRole("button", { name: "Refresh" })
      .click();
    await expect
      .poll(
        async () => {
          await page
            .getByRole("region", { name: "Team readiness" })
            .getByRole("button", { name: "Refresh" })
            .click();
          return page.getByRole("cell", { name: "Submitted", exact: true }).isVisible();
        },
        { timeout: 20000 },
      )
      .toBeTruthy();
    await open.click({ timeout: 5000 });
    await expect(page.getByText("Grade preview")).toBeVisible();
    await discussion.getByRole("button", { name: "Refresh" }).click();
    await discussion.getByRole("radio", { name: "Membrane" }).press("Space");
    await discussion.getByRole("button", { name: "Confirm try 1" }).press("Enter");
    await expect(discussion).toContainText("2 points available");
    expect(await discussion.ariaSnapshot()).not.toMatch(/correct answer|solution|private score/i);
    await discussion.getByRole("radio", { name: "Nucleus" }).press("Space");
    await discussion.getByRole("button", { name: "Confirm try 2" }).press("Enter");
    await expect(discussion).toContainText("Correct");
    await discussion.getByRole("button", { name: "Submit team answers" }).click();
    await discussion.getByRole("button", { name: "Confirm submission" }).click();
    await expect(discussion).toContainText("Team submitted");
    await page
      .getByRole("region", { name: "Team readiness" })
      .getByRole("button", { name: "Refresh" })
      .click();
    await page.getByRole("button", { name: "Release grades" }).click();
    await expect(page.getByText(/^Released /).first()).toBeVisible();
    await discussion.getByRole("button", { name: "Refresh" }).click();
    await expect(discussion).toContainText("Team 2 / 40");
  } finally {
    await student.close();
  }
});
