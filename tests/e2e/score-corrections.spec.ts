import { readFileSync } from "node:fs";
import { seed } from "./local-d1";
import { activeExam } from "./active-exam";

import JSZip from "jszip";
import { type APIRequestContext, type Page, expect, test } from "@playwright/test";

// All three workflows create assignments in the same instructor and learner workspace.
test.describe.configure({ mode: "default" });

async function submittedExam(
  page: Page,
  request: APIRequestContext,
  parallelIndex: number,
  input: "pointer" | "keyboard" = "pointer",
) {
  const { student, assignmentId, assignmentTitle, learnerAction } = await activeExam(
    page,
    request,
    parallelIndex,
  );
  await learnerAction.click();
  await expect(student).toHaveURL(/\/session$/);
  await expect(student.getByTestId("delivery-state")).toHaveText("active");

  const choice = student.getByRole("radio", { name: /Thomas Jefferson/ });
  if (input === "keyboard") await choice.press("Space");
  else await choice.click();
  await expect(choice).toBeChecked();
  await expect(student.getByTestId("student-sync-status")).toContainText("Server confirmed");
  await student.reload();
  await expect(choice).toBeChecked();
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

for (const input of ["keyboard", "pointer"] as const)
  test(
    "instructor previews, applies and reverses corrections to shuffled " + input + " answers",
    async ({ page, request }, testInfo) => {
      const { student, score } = await submittedExam(page, request, testInfo.parallelIndex, input);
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
    },
  );

test("faculty review survives a cancelled preview, an applied correction and reopening", async ({
  page,
  request,
}, info) => {
  await submittedExam(page, request, info.parallelIndex);
  const open = page.getByRole("link", { name: "Review exam" });
  const review = page.getByRole("region", { name: "Exam review" });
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
  await page.goBack();
  await expect(review).toBeHidden();
  await expect(page.getByRole("link", { name: "Overview" })).toBeFocused();
  await open.press("Enter");
  await expect(review.getByText(/Completed ·/)).toBeVisible();
  await expect(review.getByRole("combobox", { name: "State" })).toHaveValue("open");
  await expect(review.getByText("No questions match these filters.")).toBeVisible();
  await review.getByRole("button", { name: "Clear filters" }).press("Enter");
  await expect(review.getByText(/Two readings supported/)).toBeVisible();
  await expect(review.getByText(/Ambiguous wording/)).toBeVisible();
  await page.getByRole("link", { name: "Performance report" }).click();
  const dialog = page.getByRole("region", { name: "Assessment performance report" });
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
  const htmlDownload = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download HTML" }).press("Enter");
  const exportedHtml = readFileSync(await (await htmlDownload).path(), "utf8");
  expect(exportedHtml).not.toMatch(privateText);
  const copy = await page.context().newPage();
  await copy.setContent(exportedHtml);
  await expect(copy.locator("html")).toHaveAttribute("lang", "en-US");
  await expect(copy.getByRole("heading", { level: 1 })).toHaveText(report.title);
  await expect(copy.getByRole("table")).toHaveCount(2);
  expect(await copy.getByRole("rowheader").count()).toBeGreaterThan(0);
  await expect(copy.locator("body")).toContainText(report.summary);
  await copy.close();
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

test("keyboard access to released instructions on a narrow home after the exam closes", async ({
  page,
  request,
  baseURL,
  browser,
}, info) => {
  test.skip(baseURL !== "http://127.0.0.1:4173", "Local synthetic records");
  const {
    student: examSession,
    assignmentId: id,
    assignmentTitle,
  } = await submittedExam(page, request, info.parallelIndex);
  await examSession.close();
  const student = await browser.newPage({ baseURL, viewport: { width: 360, height: 780 } });
  student.setDefaultTimeout(5000);
  expect(id).toMatch(/^[a-zA-Z0-9_-]+$/);
  const edition = "spring";
  const decision = JSON.stringify({
    edition,
    revision: 0,
    state: "Below",
    requirements: [{ label: "Safety", state: "Below", earned: "0", maximum: "12", minimum: "8" }],
  });
  const activity = {
    title: "Demonstration",
    why: "Practice",
    action: "Bring your workbook",
    resource: "https://example.edu/lab",
    contact: "Lab desk",
    retry: "Book a review",
    verifier: "Observer",
    criteria: "Private checklist",
    days: 7,
  };
  const plan = JSON.stringify({ followUp: { edition, tasks: [{ index: 0, activity }] } });
  try {
    seed(`UPDATE assessment_item_metadata SET metadata_json=json_set(metadata_json,'$.passingStandard',json('{"edition":"spring"}')) WHERE assessment_version_id=(SELECT assessment_version_id FROM assignments WHERE id='${id}');
 INSERT INTO qflow_publish_requests(id,tenant_id,qflow_tenant_id,qflow_assessment_id,assessment_slug,package_url,package_name,export_format,request_sha256,package_sha256,package_size_bytes,assessment_id,assessment_version_id,status,payload_json,fetched_at,created_at,updated_at)
 SELECT id,'tenant_local_demo','sample',id,id,'https://example.edu/file','sample','qti','r','p',1,assessment_id,assessment_version_id,'complete','${plan}','now','now','now' FROM assignments WHERE id='${id}';
 INSERT INTO standard_decisions SELECT id,0,'${decision}','now','spring' FROM attempt_results WHERE assignment_id='${id}';
 INSERT INTO exam_review_events(assignment_id,assessment_version_id,actor_json,created_at,action_json,attempt_count,revision_count) SELECT id,assessment_version_id,'{}','now','{}',1,0 FROM assignments WHERE id='${id}';
 INSERT INTO performance_reports VALUES('${id}','${id}',1,last_insert_rowid(),'lead','{}',X'00');
 INSERT INTO standard_releases SELECT '${id}',id,'${decision}','2026-09-09' FROM attempt_results WHERE assignment_id='${id}';
 UPDATE assignments SET status='closed' WHERE id='${id}';`);
    const path = "/api/instructor/assignments/" + id + "/follow-up";
    const [row] = (await (await page.request.get(path)).json()).rows;
    const res = await page.request.post(path, {
      data: {
        action: "Release",
        key: row.key,
        learner: row.learner,
        due: "2099-09-16",
        note: "Private observation",
      },
    });
    expect(res.status(), await res.text()).toBe(200);
    await student.goto("/api/auth/institutional/login?profile=demo-student&redirectTo=/");
    const box = student.getByRole("region", { name: "My follow-up" });
    const button = box.getByRole("button", { name: new RegExp(assignmentTitle) });
    await button.press("Enter");
    const resource = box.getByRole("link", { name: activity.resource });
    await expect(resource).toBeVisible();
    await student.keyboard.press("Tab");
    await expect(resource).toBeFocused();
    await expect(resource).toHaveAttribute("href", activity.resource);
    await expect(box).not.toContainText("Private");
    expect(await box.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await box.getByRole("button", { name: "Acknowledge instructions" }).press("Enter");
    await expect(box.getByRole("status")).toContainText("Acknowledged");
    await student.emulateMedia({ media: "print" });
    await expect(box.getByText(activity.action)).toBeVisible();
    await expect(box.getByRole("button", { name: "Refresh" })).toBeHidden();
    const advisor = await browser.newPage({ baseURL });
    advisor.setDefaultTimeout(5000);
    try {
      await advisor.goto("/api/auth/institutional/login?profile=demo-student-alt&redirectTo=/");
      const actor = (await (await advisor.request.get("/api/auth/session")).json()).learner.id;
      expect(actor).toMatch(/^[a-zA-Z0-9_-]+$/);
      expect(row.learner).toMatch(/^[a-zA-Z0-9_-]+$/);
      seed(`INSERT INTO sections VALUES('${id}','tenant_local_demo','fixture','${id}','${id}','now','now');
       INSERT INTO section_memberships VALUES('${id}','${id}','${row.learner}','learner','active','now','now');
       INSERT INTO advising_staff VALUES('${id}','${actor}','lead');
       INSERT INTO advising_courses VALUES('${id}','${id}','2026-09-01');
       INSERT INTO advising_plans VALUES('${id}','${row.learner}','legacy','Old demonstration','https://example.edu/lab','2026-09-16',NULL);`);
      await advisor.reload();
      await advisor.getByRole("button", { name: "Advising · " + id }).press("Enter");
      const dialog = advisor.getByRole("dialog", { name: "Advising" });
      await dialog.getByText("Review manual plans (1)").press("Enter");
      await expect(dialog.getByText(/Matched · Morgan Lee/)).toBeVisible();
      await dialog.getByLabel("Released activity").selectOption({ index: 1 });
      await dialog.getByRole("button", { name: "Replace manual tracking" }).press("Enter");
      await expect(dialog.getByText("Review manual plans (1)")).toHaveCount(0);
      await dialog
        .getByRole("combobox", { name: "View", exact: true })
        .selectOption("All students");
      await dialog.getByRole("button", { name: "Morgan Lee" }).press("Enter");
      await dialog.locator(".advice-exam summary").press("Enter");
      await expect(dialog.locator(".advice-exam")).toContainText("Instructions acknowledged");
      await expect(dialog).not.toContainText("Private observation");
    } finally {
      await advisor.close();
    }
  } finally {
    seed(
      `DELETE FROM sections WHERE id='${id}' AND source_kind='fixture'; DELETE FROM follow_up_events WHERE assignment_id='${id}'; DELETE FROM qflow_publish_requests WHERE id='${id}';`,
    );
    await student.close();
  }
});
