import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import JSZip from "jszip";
import { annualFixture } from "../fixtures/annual";
import { publishFixture } from "./active-exam";
import { seed } from "./local-d1";
test("a chair reviews documentary evidence and publishes an accessible index", async ({
  page,
  request,
  baseURL,
}) => {
  test.skip(baseURL !== "http://127.0.0.1:4173", "Local D1 fixture");
  const prefix = "accred" + Date.now();
  const published = await publishFixture(request, prefix, 12);
  const queries = annualFixture(prefix, published.assessmentVersionId, published.assessmentId);
  seed(queries.join(";"));
  try {
    await page.goto("/institution");
    await page.getByRole("button", { name: "Accreditation", exact: true }).click();
    const panel = page.locator(".register");
    const field = (name: string) => panel.locator('[name="' + name + '"]');
    const fill = async (values: Record<string, string>) => {
      for (const [key, value] of Object.entries(values)) await field(key).fill(value);
    };
    const click = async (value: string) => panel.locator('button[value="' + value + '"]').click();
    await panel
      .getByRole("combobox", { name: "Program", exact: true })
      .selectOption(prefix + "-program");
    await fill({
      name: "School review",
      edition: "2026",
      reference: "Handbook",
      from: "2025-01-01",
      to: "2027-01-01",
      due: "2026-12-31",
      checkpoints: "2025-12-31,2026-12-31",
      owner: "Dean",
      committee: "Board",
      cohort: "All",
      target: "80",
    });
    await click("preview");
    await click("create");
    const minutes = panel.getByRole("button", { name: /^CAL ·/ });
    await minutes.press("Enter");
    await field("action").selectOption("Link");
    await field("source").selectOption("Document");
    await fill({
      reference: "CAL-234",
      edition: "Fall",
      expires: "2099-01-01",
      reason: "Committee minutes",
    });
    await click("record");
    await expect(panel.locator("tr").filter({ hasText: "Faculty calibration" })).toContainText(
      "Awaiting approval",
    );
    await field("action").selectOption("Accept");
    await field("link").selectOption({ index: 1 });
    await fill({ reason: "Verified" });
    await click("record");
    await expect(panel.locator("tr").filter({ hasText: "Faculty calibration" })).toContainText(
      "Sufficient",
    );
    await panel.getByRole("checkbox").check();
    await click("publish");
    const download = page.waitForEvent("download");
    await panel.getByRole("button", { name: /Download/ }).click();
    const zip = await JSZip.loadAsync(readFileSync(await (await download).path()));
    expect(await zip.file("receipt.csv")!.async("string")).toContain("Withheld");
    expect(await zip.file("index.html")!.async("string")).not.toContain("CAL-234");
    const pdfBytes = await zip.file("index.pdf")!.async("uint8array");
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const pdf = await getDocument({ data: pdfBytes }).promise;
    expect((await pdf.getMarkInfo())?.get("Marked")).toBe(true);
    const first = await pdf.getPage(1);
    expect(JSON.stringify(await first.getStructTree())).toMatch(/H1.*H2.*H2/);
    const words = (await first.getTextContent()).items
      .map((i) => ("str" in i ? i.str : ""))
      .join(" ")
      .replace(/\s+/g, " ");
    expect(words).toMatch(/School review.*DATA.*CAL.*Faculty calibration minutes/);
    expect(words).not.toMatch(/CAL-234|Verified|Committee minutes/);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  } finally {
    await page.close();
    seed(`DELETE FROM accreditation_editions WHERE cycle IN (SELECT id FROM accreditation_cycles WHERE program='${prefix}-program');
DELETE FROM accreditation_events WHERE cycle IN (SELECT id FROM accreditation_cycles WHERE program='${prefix}-program');
DELETE FROM accreditation_cycles WHERE program='${prefix}-program';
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
