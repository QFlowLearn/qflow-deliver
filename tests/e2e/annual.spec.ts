import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import JSZip from "jszip";
import { annualFixture } from "../fixtures/annual";
import { activeExam, publishFixture } from "./active-exam";
import { seed } from "./local-d1";
test("committee approves two years with a keyboard and downloads the tagged packet", async ({
  page,
  request,
  baseURL,
}, info) => {
  test.skip(baseURL !== "http://127.0.0.1:4173", "Local D1 fixture");
  const prefix = "review" + Date.now();
  const published = await publishFixture(request, prefix, 12);
  const queries = annualFixture(prefix, published.assessmentVersionId, published.assessmentId);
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
    await enter("Competency evidence");
    await enter("Annual review");
    const dialog = page.getByRole("dialog", { name: "Competency evidence" });
    await dialog
      .getByRole("combobox", { name: "Program", exact: true })
      .selectOption(prefix + "-program");
    for (const [name, year] of [
      ["Prior period", 2025],
      ["Current period", 2026],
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
    await enter("Preview attainment");
    await expect(dialog.getByText("Decline of 5 percentage points")).toBeVisible();
    const results = dialog.getByRole("table", { name: "Program attainment" });
    await expect(results.locator("tbody tr").first().locator("td")).toHaveText([
      "110",
      "100",
      "100",
      "76",
      "10",
      "76%",
      "Below target",
    ]);
    await expect(results.locator("tbody tr").last().locator("td")).toHaveText([
      "105",
      "100",
      "100",
      "71",
      "5",
      "71%",
      "Below target",
    ]);
    await dialog
      .getByLabel("Finding", { exact: true })
      .fill("The target was missed in both years.");
    await dialog
      .getByLabel("Proposed change")
      .fill("Introduce weekly data interpretation seminars.");
    await dialog.getByLabel("Owner", { exact: true }).fill("Curriculum committee");
    await dialog.getByLabel("Due date").fill("2027-03-01");
    await dialog.getByLabel("Next review period").fill("2027");
    await enter("Approve and freeze packet");
    const downloading = page.waitForEvent("download");
    await enter("Download packet");
    const zip = await JSZip.loadAsync(readFileSync(await (await downloading).path()));
    const pdfBytes = await zip.file("review.pdf")!.async("uint8array");
    await info.attach("annual.pdf", {
      body: Buffer.from(pdfBytes),
      contentType: "application/pdf",
    });
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const pdf = await getDocument({ data: pdfBytes }).promise;
    expect((await pdf.getMarkInfo())?.get("Marked")).toBe(true);
    const first = await pdf.getPage(1);
    expect(JSON.stringify(await first.getStructTree())).toMatch(/H1.*H2.*Table.*TR.*TH.*TD/);
    const words = (await first.getTextContent()).items
      .map((i) => ("str" in i ? i.str : ""))
      .join(" ")
      .replace(/\s+/g, " ");
    expect(words).toMatch(
      /Decline of 5 percentage points.*110 100 100 76 10 76%.*105 100 100 71 5 71%/,
    );
    expect(words).not.toContain("private-");
  } finally {
    await page.close();
    seed(`DELETE FROM competency_packets WHERE scope='annual:${prefix}-program';
 DELETE FROM attempt_results WHERE assignment_id IN ('${prefix}-2025','${prefix}-2026');
 DELETE FROM result_finalizations WHERE assignment_id IN ('${prefix}-2025','${prefix}-2026');
 DELETE FROM attempt_entries WHERE assignment_id IN ('${prefix}-2025','${prefix}-2026');
 DELETE FROM assignments WHERE id IN ('${prefix}-2025','${prefix}-2026');
 DELETE FROM assessment_item_standard_alignments WHERE id LIKE '${prefix}-map-%';
 DELETE FROM sections WHERE source_kind='annual-fixture' AND id LIKE '${prefix}-%';
 DELETE FROM harbor_learners WHERE id LIKE '${prefix}-%-private-%'`);
  }
});
