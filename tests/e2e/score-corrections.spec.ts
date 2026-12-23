import { readFileSync } from "node:fs";
import path from "node:path";

import JSZip from "jszip";
import { type APIRequestContext, expect, test } from "@playwright/test";

const workerOrigin = "http://127.0.0.1:8787";
const fixtureRoot = path.resolve(process.cwd(), "tests/fixtures/qti/presidents-sampler-demo");

async function createFixturePackage(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("imsmanifest.xml", readFileSync(path.join(fixtureRoot, "imsmanifest.xml"), "utf8"));
  for (let i = 1; i <= 12; i++) {
    const name = "items/item-" + i + ".xml";
    zip.file(
      name,
      readFileSync(path.join(fixtureRoot, name), "utf8").replace(
        'max-choices="1"',
        'shuffle="true" max-choices="1"',
      ),
    );
  }
  return zip.generateAsync({ type: "nodebuffer" });
}

async function publishFixture(
  request: APIRequestContext,
  seed: string,
): Promise<{
  assessmentId: string;
  assessmentVersionId: string;
}> {
  const response = await request.post(`${workerOrigin}/internal/publish?assessmentSlug=${seed}`, {
    headers: {
      "content-type": "application/zip",
      "x-harbor-package-name": "score-corrections.zip",
      "x-harbor-tenant-id": "tenant_local_demo",
    },
    data: await createFixturePackage(),
  });

  expect(response.status()).toBe(201);
  return response.json();
}

test("instructor previews, applies and reverses corrections to a submitted exam using the keyboard", async ({
  page,
  request,
}, testInfo) => {
  const published = await publishFixture(
    request,
    `corrections-${testInfo.parallelIndex}-${Date.now()}`,
  );

  test.setTimeout(90000);
  await page.goto("/");
  await page.getByTestId("password-login-button").click();
  await page.getByTestId("institutional-login-button").click();
  await expect(page.getByTestId("signed-in-learner")).toHaveText("Morgan Lee");

  const learnerId = await page.evaluate(async () => {
    const response = await fetch("/api/auth/session");
    const body = await response.json();
    return body.learner.id as string;
  });

  const assignmentTitle = `Scoring review ${Date.now()}`;

  await page.getByTestId("nav-link-assessments").click();
  await expect(page).toHaveURL(/\/assessments$/);
  await page.getByTestId("assessment-new-button").click();
  await page.getByTestId("assessment-package-select").selectOption(published.assessmentVersionId);
  await page.getByTestId("assessment-title-input").fill(assignmentTitle);
  await page.getByText("Targets", { exact: true }).click();
  await page.getByTestId("assessment-learner-targets-input").fill(learnerId);
  await page.getByTestId("assessment-save-button").click();

  const assignmentCard = page
    .locator('[data-testid^="assessment-card-"]')
    .filter({ hasText: assignmentTitle });
  await expect(assignmentCard).toBeVisible();
  await expect(assignmentCard).toContainText(assignmentTitle);
  const assignmentCardTestId = await assignmentCard.getAttribute("data-testid");
  const assignmentId = assignmentCardTestId?.replace("assessment-card-", "") ?? "";
  expect(assignmentId).not.toBe("");
  await page.getByTestId("assessment-activate-button").click();
  await expect(page.getByTestId("selected-assessment-status")).toHaveText("active");
  await expect(page.getByTestId("assessment-activate-button")).toHaveCount(0);
  await expect(page.getByTestId("assessment-close-button")).toBeVisible();

  const student = await page.context().newPage();
  await student.goto("/");
  const learnerAction = student.getByTestId(`student-assessment-action-${assignmentId}`);
  await expect(learnerAction).toHaveText("Start Assessment");
  await learnerAction.click();
  await expect(student).toHaveURL(/\/session$/);
  await expect(student.getByTestId("delivery-state")).toHaveText("active");

  await student.getByText("Thomas Jefferson", { exact: true }).click();
  for (let i = 2; i <= 12; i++) {
    await student.getByTestId("next-item-button").click();
    await expect(student.getByTestId("current-item-position")).toHaveText(
      "Question " + i + " of 12",
    );
  }
  await student.getByTestId("submit-attempt-button").click();
  await expect(student.getByTestId("delivery-state")).toHaveText("submitted");
  await student.getByRole("button", { name: "View results" }).click();
  const score = student.getByTestId("latest-submitted-score");
  await expect(score).toHaveText("0 / 12", { timeout: 45000 });
  await page.getByTestId("nav-link-analytics").click();
  const open = page.getByRole("button", { name: "Adjust scoring" });
  await open.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/George Washington/)).toBeVisible();
  await dialog.getByLabel("Scoring decision").selectOption("accept-additional-response");
  await dialog.getByLabel("Answer choice").selectOption("C");
  const preview = dialog.getByRole("button", { name: "Preview changes" });
  await expect(preview).toBeDisabled();
  await dialog.getByLabel("Reason").fill("Both readings are defensible");
  await preview.press("Enter");
  await expect(dialog.getByText(/1 increased · 0 decreased/)).toBeVisible();
  await dialog.getByText("Individual changes").click();
  await expect(dialog.getByRole("row", { name: /Morgan Lee/ })).toContainText("8.33");
  await dialog.getByRole("button", { name: "Edit decision" }).press("Enter");
  await expect(dialog.getByLabel("Reason")).toHaveValue("Both readings are defensible");
  await preview.press("Enter");
  await expect(dialog.getByText(/1 increased · 0 decreased/)).toBeVisible();
  await student.reload();
  await student.getByRole("button", { name: "View results" }).click();
  await expect(score).toHaveText("0 / 12");
  await dialog.getByRole("button", { name: "Apply correction" }).press("Enter");
  await expect(dialog.getByText("Correction applied.")).toBeVisible();
  await student.reload();
  await student.getByRole("button", { name: "View results" }).click();
  await expect(score).toHaveText("1 / 12");
  await dialog.getByLabel("Scoring decision").selectOption("reverse");
  await dialog.getByLabel("Reason").fill("Original key verified");
  await preview.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("lower 1 score");
  await dialog.getByRole("button", { name: "Confirm reversal" }).press("Enter");
  await expect(dialog.getByText("Correction reversed.")).toBeVisible();
  await student.reload();
  await student.getByRole("button", { name: "View results" }).click();
  await expect(score).toHaveText("0 / 12");
  await dialog.getByRole("combobox", { name: "Question", exact: true }).selectOption("item-12");
  await expect(dialog.getByRole("row", { name: "Omitted 1" })).toBeVisible();
  await dialog.getByLabel("Scoring decision").selectOption("award-full-credit");
  await dialog.getByLabel("Reason").fill("Missing illustration");
  await preview.press("Enter");
  await expect(dialog.getByText(/1 increased · 0 decreased/)).toBeVisible();
  await dialog.getByRole("button", { name: "Apply correction" }).press("Enter");
  await expect(dialog.getByText("Correction applied.")).toBeVisible();
  await dialog.getByLabel("Scoring decision").selectOption("exclude-from-score");
  await dialog.getByLabel("Reason").fill("Omit from the exam");
  await preview.press("Enter");
  await expect(dialog.getByText(/Possible points 12 → 11/)).toBeVisible();
  await dialog.getByRole("button", { name: "Apply correction" }).press("Enter");
  await expect(dialog.getByText("Correction applied.")).toBeVisible();
  await dialog.getByRole("combobox", { name: "Question", exact: true }).selectOption("item-1");
  await dialog.getByLabel("Scoring decision").selectOption("set-correct-response");
  await dialog.getByLabel("Answer choice").selectOption("C");
  await dialog.getByLabel("Reason").fill("Verified a keying error");
  await preview.press("Enter");
  await expect(dialog.getByText(/1 increased · 0 decreased/)).toBeVisible();
  await dialog.getByRole("button", { name: "Apply correction" }).press("Enter");
  await expect(dialog.getByText("Correction applied.")).toBeVisible();
  await student.reload();
  await student.getByRole("button", { name: "View results" }).click();
  await expect(score).toHaveText("1 / 11");
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
});
