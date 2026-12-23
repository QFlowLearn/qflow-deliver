import { readFileSync } from "node:fs";
import path from "node:path";

import JSZip from "jszip";
import { type APIRequestContext, type Page, expect, test } from "@playwright/test";

// All three workflows create assignments in the same instructor and learner workspace.
test.describe.configure({ mode: "default" });

const workerOrigin = "http://127.0.0.1:8787";
const fixtureRoot = path.resolve(process.cwd(), "tests/fixtures/qti/presidents-sampler-demo");

async function createFixturePackage(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "imsmanifest.xml",
    readFileSync(path.join(fixtureRoot, "imsmanifest.xml"), "utf8").replace(
      '<file href="items/item-1.xml"/>',
      `<metadata><standard-alignment standard-id="DATA-04" framework="School" version="2026">Interpret data</standard-alignment></metadata><file href="items/item-1.xml"/>`,
    ),
  );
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

async function submittedExam(page: Page, request: APIRequestContext, parallelIndex: number) {
  const published = await publishFixture(request, `corrections-${parallelIndex}-${Date.now()}`);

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

  const assignmentTitle = `Scoring review ${parallelIndex}-${Date.now()}`;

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
  return { student, score, assignmentTitle, assignmentId };
}

test("instructor previews, applies and reverses corrections to a submitted exam using the keyboard", async ({
  page,
  request,
}, testInfo) => {
  const { student, score } = await submittedExam(page, request, testInfo.parallelIndex);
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
  await expect(dialog.locator('form > [tabindex="-1"]')).toBeFocused();
  await expect(dialog.getByText(/1 increased · 0 decreased/)).toBeVisible();
  await dialog.getByText("Individual changes").click();
  await expect(dialog.getByRole("row", { name: /Morgan Lee/ })).toContainText("8.33");
  await dialog.getByRole("button", { name: "Edit decision" }).press("Enter");
  await expect(dialog.getByLabel("Reason")).toHaveValue("Both readings are defensible");
  await preview.press("Enter");
  await expect(dialog.locator('form > [tabindex="-1"]')).toBeFocused();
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
  await expect(dialog.locator('form > [tabindex="-1"]')).toBeFocused();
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
  await expect(dialog.locator('form > [tabindex="-1"]')).toBeFocused();
  await expect(dialog.getByText(/1 increased · 0 decreased/)).toBeVisible();
  await dialog.getByRole("button", { name: "Apply correction" }).press("Enter");
  await expect(dialog.getByText("Correction applied.")).toBeVisible();
  await dialog.getByLabel("Scoring decision").selectOption("exclude-from-score");
  await dialog.getByLabel("Reason").fill("Omit from the exam");
  await preview.press("Enter");
  await expect(dialog.locator('form > [tabindex="-1"]')).toBeFocused();
  await expect(dialog.getByText(/Possible points 12 → 11/)).toBeVisible();
  await dialog.getByRole("button", { name: "Apply correction" }).press("Enter");
  await expect(dialog.getByText("Correction applied.")).toBeVisible();
  await dialog.getByRole("combobox", { name: "Question", exact: true }).selectOption("item-1");
  await dialog.getByLabel("Scoring decision").selectOption("set-correct-response");
  await dialog.getByLabel("Answer choice").selectOption("C");
  await dialog.getByLabel("Reason").fill("Verified a keying error");
  await preview.press("Enter");
  await expect(dialog.locator('form > [tabindex="-1"]')).toBeFocused();
  await expect(dialog.getByText(/1 increased · 0 decreased/)).toBeVisible();
  await dialog.getByRole("button", { name: "Apply correction" }).press("Enter");
  await expect(dialog.getByText("Correction applied.")).toBeVisible();
  await student.reload();
  await student.getByRole("button", { name: "View results" }).click();
  await expect(score).toHaveText("1 / 11");
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
});

test("faculty review survives a cancelled preview, an applied correction and reopening", async ({
  page,
  request,
}, info) => {
  await submittedExam(page, request, info.parallelIndex);
  const open = page.getByRole("button", { name: "Review exam" });
  const review = page.getByRole("dialog", { name: "Exam review" });
  const finish = review.getByRole("button", { name: "Finish review" });
  await open.press("Enter");
  await expect(review.getByText("12 open")).toBeVisible();
  await expect(finish).toBeDisabled();
  await review.getByText(/Review criteria/).press("Enter");
  await review.getByLabel("Correct at or below").fill("");
  await review.getByRole("button", { name: "Save criteria" }).press("Enter");
  await expect(review.getByText("0 open")).toBeVisible();
  await review.getByText(/Review criteria/).press("Enter");
  await review.getByText("Add manual flag").press("Enter");
  await review.getByLabel("Challenge summary").fill("Ambiguous wording");
  await review.getByRole("button", { name: "Save flag" }).press("Enter");
  await expect(review.getByText("1 open")).toBeVisible();
  await review.getByRole("combobox", { name: "Reason" }).selectOption("manual");
  await review.getByRole("combobox", { name: "State" }).selectOption("open");
  await expect(review.getByText("1 of 12 questions")).toBeVisible();
  const correction = page.getByRole("dialog", { name: "Adjust scoring" });
  const adjust = review.getByRole("button", { name: "Adjust scoring" });
  for (const apply of [false, true]) {
    await adjust.press("Enter");
    await correction.getByLabel("Scoring decision").selectOption("accept-additional-response");
    await correction.getByLabel("Answer choice").selectOption("C");
    await correction.getByLabel("Reason").fill("Second interpretation");
    await correction.getByRole("button", { name: "Preview changes" }).press("Enter");
    await expect(correction.locator('form > [tabindex="-1"]')).toBeFocused();
    await expect(correction.getByText(/1 increased/)).toBeVisible();
    if (apply) {
      await correction.getByRole("button", { name: "Apply correction" }).press("Enter");
      await expect(correction.getByText("Correction applied.")).toBeVisible();
    }
    const [refresh] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().endsWith("/exam-review") && response.request().method() === "GET",
      ),
      page.keyboard.press("Escape"),
    ]);
    expect(refresh.ok()).toBe(true);
    await expect(correction).toBeHidden();
    await expect(adjust).toBeFocused();
    await expect(review.getByText("1 open")).toBeVisible();
    await expect(finish).toBeDisabled();
  }
  await expect(review.getByText(/Active correction/)).toContainText("Second interpretation");
  await expect(review.getByRole("row", { name: /Original 0 \/ 1/ })).toBeVisible();
  await expect(review.getByRole("row", { name: /Current 1 \/ 1/ })).toBeVisible();
  await review.getByLabel("Faculty rationale").fill("Two readings supported");
  await review.getByLabel("Next use").selectOption("revise");
  await review.getByRole("button", { name: "Record scoring decision" }).press("Enter");
  await expect(review.getByText("0 of 12 questions")).toBeVisible();
  await finish.press("Enter");
  await expect(review.getByText("Review completed")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await open.press("Enter");
  await expect(review.getByText(/Completed ·/)).toBeVisible();
  await expect(review.getByText(/Two readings supported/)).toBeVisible();
  await expect(review.getByText(/Ambiguous wording/)).toBeVisible();
  await review.getByRole("button", { name: "Performance report" }).click();
  const dialog = page.getByRole("dialog", { name: "Assessment performance report" });
  const proof = dialog.getByRole("article");
  await dialog.getByLabel("Faculty summary").fill("Review completed by the block team.");
  await dialog.getByLabel("Item 01 rationale").fill("Clarify wording before the next sitting.");
  await expect(proof).toContainText("Clarify wording");
  const privateText =
    /Ambiguous wording|Two readings supported|Second interpretation|Morgan Lee|Thomas Jefferson|George Washington|Opening Warmup/;
  await expect(proof).not.toContainText(privateText);
  const approval = page.waitForResponse(
    (response) =>
      response.url().endsWith("/performance-report") && response.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: "Approve and save edition" }).click();
  const response = await approval;
  expect(response.ok(), await response.text()).toBeTruthy();
  const { report } = (await response.json()).editions[0];
  expect(report).toMatchObject({
    submissions: 1,
    increased: 1,
    original: { mean: 0 },
    final: { mean: expect.closeTo(8.333333, 5) },
  });
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download PDF" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe(report.id + ".pdf");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(readFileSync(await file.path())) });
  const pdf = await task.promise;
  const metadata = await pdf.getMetadata();
  expect(metadata.info).toMatchObject({
    Language: "en-US",
    Title: "Assessment performance report - " + report.title,
  });
  expect(await pdf.getAttachments()).toBeNull();
  expect((await pdf.getMarkInfo())?.get("Marked")).toBe(true);
  const first = await pdf.getPage(1);
  const tags = JSON.stringify(await first.getStructTree());
  expect(tags).toMatch(/H1.*Table.*TR.*TH.*TD.*H2/);
  const words = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const content = await (await pdf.getPage(i)).getTextContent();
    words.push(...content.items.map((part) => ("str" in part ? part.str : "")));
  }
  const text = words.join(" ").replace(/\s+/g, " ");
  const html = (await proof.innerText()).replace(/\s+/g, " ");
  for (const phrase of [
    report.title,
    report.id,
    "0%",
    "8.33%",
    "0/1",
    "1/1",
    report.summary,
    report.decisions[0].summary,
    "Fewer than two complete attempts",
  ]) {
    expect(text).toContain(phrase);
    expect(html).toContain(phrase);
  }
  expect(text).toContain("Page 1");
  expect(text + JSON.stringify(metadata) + metadata.metadata?.getRaw()).not.toMatch(privateText);
  await task.destroy();
});

test("a director selects a published competency, records follow-up and exports only released cells", async ({
  page,
  request,
}, info) => {
  const { assignmentTitle, assignmentId } = await submittedExam(page, request, info.parallelIndex);
  await expect(page.getByRole("region", { name: "Analytics summary" })).toBeVisible();
  await page.getByRole("button", { name: "Competency evidence" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Competency evidence" });
  const subject = dialog.getByRole("combobox", { name: "Competency", exact: true });
  await expect(dialog.getByRole("checkbox", { name: new RegExp(assignmentTitle) })).toBeChecked();
  await expect(subject).toContainText("DATA-04 · Interpret data · School · 2026");
  await subject.selectOption({ index: 1 });
  await dialog.getByRole("button", { name: "Compare assessments" }).press("Enter");
  await expect(dialog.getByRole("cell", { name: "Suppressed" })).toBeVisible();
  await dialog.getByText(/Program actions/).press("Enter");
  await dialog.getByLabel("Program action", { exact: true }).fill("Revisit the workshop");
  await dialog.getByLabel("Responsible role").fill("Block chair");
  await dialog.getByLabel("Follow-up assessment").selectOption(assignmentId);
  await dialog.getByRole("button", { name: "Record action" }).click();
  await expect(dialog.getByText(/Block chair · Revisit/)).toBeVisible();
  const event = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Export evidence packet" }).click();
  const zip = await JSZip.loadAsync(readFileSync(await (await event).path()));
  const summary = await zip.file("summary.html")!.async("string");
  expect(summary).toContain("Suppressed");
  expect(summary).not.toMatch(/Revisit the workshop|George Washington|Morgan Lee/);
  const print = await page.context().newPage();
  await print.setContent(summary);
  await print.emulateMedia({ media: "print" });
  await expect(print.getByRole("heading", { name: /DATA-04/ })).toBeVisible();
  await expect(print.getByRole("row", { name: new RegExp(assignmentTitle) })).toContainText(
    "Suppressed",
  );
  await expect(dialog.getByText("Saved packets (1)")).toBeVisible();
});
