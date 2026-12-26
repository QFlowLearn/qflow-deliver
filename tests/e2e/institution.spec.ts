import { expect, test } from "@playwright/test";
import { seed } from "./local-d1";

test("reconciles a cross-listed class without counting shared students twice", async ({ page }) => {
  const key = "campus" + Date.now();
  const students = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<200) ";
  seed(
    students +
      `INSERT INTO harbor_learners(id,tenant_id,display_name,created_at,updated_at) SELECT '${key}'||i,'tenant_local_demo','${key} learner '||i,datetime('now'),datetime('now') FROM n;` +
      ["Engineering", "Design", "Joint"]
        .map(
          (title, j) => `
INSERT INTO sections VALUES('${key}${title}','tenant_local_demo','csv','${key}${title}','${key} ${title}',datetime('now'),datetime('now'));
${students}INSERT INTO section_memberships SELECT '${key}${title}'||i,'${key}${title}','${key}'||i,'learner','active',datetime('now'),datetime('now') FROM n WHERE ${["i<=120", "i>120", "i<=30 OR i BETWEEN 121 AND 140"][j]};`,
        )
        .join(""),
  );
  try {
    await page.goto("/institution");
    const panel = page.locator(".campus");
    const click = (name: string) => panel.getByRole("button", { name, exact: true }).click();
    const field = (name: string) => panel.locator('[name="' + name + '"]');
    async function choose(name: string, title: string) {
      const value = await field(name)
        .locator("option")
        .filter({ hasText: key + " " + title })
        .first()
        .getAttribute("value");
      await field(name).selectOption(value!);
    }
    async function save(text: string) {
      await click("Preview changes");
      await expect(panel.locator(".campus-preview strong")).toContainText(text);
      await click("Apply changes");
      await expect(panel.getByText("Saved ·", { exact: false })).toBeVisible();
    }
    async function add(kind: string, title: string, parent?: string) {
      await field("kind").selectOption(kind);
      await field("name").fill(key + " " + title);
      if (parent) await choose("parent", parent);
      if (kind === "cohort" || kind === "course") await choose("period", "2028");
      await field("owner").selectOption({ index: 1 });
      await save(key + " " + title);
    }
    await add("period", "2028");
    for (const [school, program] of [
      ["Engineering", "BEng"],
      ["Design", "BDes"],
    ]) {
      await add("school", school);
      await add("program", program, school);
      await add("cohort", program + " class", program);
    }
    await add("course", "STAT", "Engineering");
    await click("Enrollment");
    for (const [program, title, count] of [
      ["BEng", "Engineering", "120"],
      ["BEng", "Engineering", "0"],
      ["BDes", "Design", "80"],
    ]) {
      await choose("scope", program);
      await choose("source", title);
      await save(" · " + count + " new");
    }
    await click("Structure");
    await click("Map sections");
    await choose("scope", "STAT");
    for (const title of ["BEng class", "BDes class", "Joint"])
      await panel
        .getByRole("checkbox", { name: new RegExp(key + " " + title) })
        .first()
        .check();
    await save("200 distinct students · 50 enrolled");
    await page.reload();
    await click("Enrollment");
    await expect(panel.locator("summary").filter({ hasText: key + " STAT" })).toContainText(
      "50 students",
    );
    await click("Access");
    await field("actor").selectOption(key + "1");
    await field("role").selectOption("advisor");
    await choose("scope", "BEng");
    await save("Advisor");
    await field("actor").selectOption(key + "1");
    await panel.getByText("1 active cohort").click();
    await expect(panel.locator("details p")).toContainText(key + " BEng class");
    await click("Revoke access");
    await field("grant").selectOption({ index: 1 });
    await save("Revoke advisor");
    await click("Structure");
    await add("period", "2029");
    await click("Rollover");
    await choose("scope", "2028");
    await choose("period", "2029");
    for (const title of ["BEng class", "BDes class", "STAT"])
      await panel.getByRole("checkbox", { name: new RegExp(key + " " + title) }).check();
    await click("Preview changes");
    await expect(panel.locator(".campus-preview")).toContainText("needs next term");
    const download = page.waitForEvent("download");
    await click("Download exceptions");
    expect((await download).suggestedFilename()).toBe("institution-exceptions.csv");
    await click("Apply changes");
    await expect(panel.getByText("Saved ·")).toBeVisible();
    await click("Enrollment");
    await expect(
      panel
        .locator("summary")
        .filter({ hasText: key + " STAT" })
        .filter({ hasText: "2029" }),
    ).toContainText("0 students");
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  } finally {
    const units = "SELECT id FROM institution_units WHERE name LIKE '" + key + "%'";
    seed(`DELETE FROM institution_history WHERE summary LIKE '%${key}%';
DELETE FROM institution_grants WHERE actor LIKE '${key}%';
DELETE FROM institution_sections WHERE course IN (${units});
DELETE FROM institution_courses WHERE course IN (${units});
DELETE FROM section_memberships WHERE learner_id LIKE '${key}%';
DELETE FROM sections WHERE id LIKE '${key}%' OR id IN (${units});
DELETE FROM institution_units WHERE name LIKE '${key}%';
DELETE FROM harbor_learners WHERE id LIKE '${key}%'`);
  }
});
