import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import JSZip from "jszip";
import { annualFixture } from "../fixtures/annual";
import { activeExam, publishFixture } from "./active-exam";
import { seed } from "./local-d1";
test("analyst compares editions after a correction and pauses daily delivery", async ({
  page,
  request,
  baseURL,
}, info) => {
  test.skip(baseURL !== "http://127.0.0.1:4173", "Local D1 fixture");
  const prefix = "research" + Date.now();
  const published = await publishFixture(request, prefix, 12);
  const queries = annualFixture(prefix, published.assessmentVersionId, published.assessmentId, [
    [2025, 200, 160, 200],
    [2026, 200, 162, 180],
  ]);
  seed(queries.join(";"));
  try {
    const { student } = await activeExam(page, request, info.parallelIndex);
    await student.close();
    await page.getByTestId("nav-link-analytics").click();
    const enter = async (name: string) => {
      const button = page.getByRole("button", { name, exact: true });
      await expect(button).toBeEnabled({ timeout: 10000 });
      await button.press("Enter");
    };
    await page.getByRole("button", { name: "Competency evidence", exact: true }).click();
    await enter("Annual review");
    const dialog = page.getByRole("dialog", { name: "Competency evidence" });
    await enter("Research reports");
    await dialog.getByLabel("Saved question").selectOption("");
    await dialog.getByLabel("Research question").fill(prefix);
    await dialog
      .getByRole("combobox", { name: "Program", exact: true })
      .selectOption(prefix + "-program");
    for (const [name, year] of [
      ["Period 1", 2025],
      ["Period 2", 2026],
    ] as const) {
      const group = dialog.getByRole("group", { name });
      await group
        .getByRole("combobox", { name: "Eligible cohort" })
        .selectOption(prefix + "-" + year);
      const skill = group.getByRole("combobox", { name: "Competency and edition" });
      await skill.selectOption(
        (await skill.getByRole("option", { name: /engineering/ }).getAttribute("value")) ?? "",
      );
      await group.getByLabel("Approved standard ID").fill("rubric-1");
    }
    await enter("Save and preview");
    const table = dialog.getByRole("table", { name: "Attainment and coverage" });
    await expect(table).toContainText("180/200");
    await expect(table).toContainText("90.0%");
    await dialog.getByText("Department activity", { exact: true }).press("Enter");
    await expect(dialog.getByRole("table", { name: "Activity by period" })).toContainText("181");
    await enter("Publish edition");
    const editions = dialog.getByRole("button", { name: /Download edition/ });
    async function readEdition(index: number, label: string, rate: string) {
      await expect(editions.nth(index)).toBeEnabled();
      const file = page.waitForEvent("download", { timeout: 6000 });
      await editions.nth(index).press("Enter");
      const path = info.outputPath(label + ".zip");
      await (await file).saveAs(path);
      const body = readFileSync(path);
      const zip = await JSZip.loadAsync(body);
      expect(await zip.file("committee.html")!.async("string")).toContain(rate);
      return body;
    }
    const original = await readEdition(0, "original", "90.0%");
    seed(
      `UPDATE attempt_result_items SET score_amended=1,base_score=score,base_max_score=max_score,score=10 WHERE attempt_result_id IN ('attempt-${prefix}-2026-private-163','attempt-${prefix}-2026-private-164','attempt-${prefix}-2026-private-165')`,
    );
    await enter("Refresh preview");
    await expect(table).toContainText("91.7%");
    await expect(dialog.getByText(/162\/180 → 165\/180/)).toBeVisible();
    await enter("Publish edition");
    await expect(editions).toHaveCount(2);
    await readEdition(0, "corrected", "91.7%");
    expect(await readEdition(1, "archived", "90.0%")).toEqual(original);
    await dialog.getByText(/Daily delivery/).press("Enter");
    await enter("Schedule daily edition");
    await enter("Pause delivery");
    await expect(dialog.getByText("Daily delivery · Off")).toBeVisible();
  } finally {
    await page.close();
    seed(`DELETE FROM research_runs WHERE question IN (SELECT id FROM research_questions WHERE title='${prefix}');
 DELETE FROM research_editions WHERE question IN (SELECT id FROM research_questions WHERE title='${prefix}');
 DELETE FROM research_questions WHERE title='${prefix}';
 DELETE FROM competency_packets WHERE scope='annual:${prefix}-program';
 DELETE FROM attempt_results WHERE assignment_id IN ('${prefix}-2025','${prefix}-2026');
 DELETE FROM result_finalizations WHERE assignment_id IN ('${prefix}-2025','${prefix}-2026');
 DELETE FROM attempt_entries WHERE assignment_id IN ('${prefix}-2025','${prefix}-2026');
 DELETE FROM assignments WHERE id IN ('${prefix}-2025','${prefix}-2026');
 DELETE FROM assessment_item_standard_alignments WHERE id LIKE '${prefix}-map-%';
 DELETE FROM sections WHERE source_kind='annual-fixture' AND id LIKE '${prefix}-%';
 DELETE FROM harbor_learners WHERE id LIKE '${prefix}-%-private-%'`);
  }
});
