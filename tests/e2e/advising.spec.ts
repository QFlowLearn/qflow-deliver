import { test, expect, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { globSync } from "node:fs";

function seed(sql: string) {
  const candidates = globSync("workers/runtime/.wrangler/state/v3/d1/*/*.sqlite").filter((file) => {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      return db.prepare("SELECT 1 FROM sqlite_master WHERE name='advising_staff'").get();
    } finally {
      db.close();
    }
  });
  expect(candidates).toHaveLength(1);
  const db = new DatabaseSync(candidates[0]);
  try {
    db.exec("BEGIN;" + sql + ";COMMIT;");
  } finally {
    db.close();
  }
}
async function login(page: Page, profile: string) {
  await page.goto("/api/auth/institutional/login?profile=" + profile + "&redirectTo=/");
  const response = await page.request.get("/api/auth/session");
  const id = (await response.json()).learner.id as string;
  expect(id).toMatch(/^[a-zA-Z0-9_-]+$/);
  return id;
}
test("keyboard advising from overdue preview to a student's completion", async ({
  page,
  browser,
  baseURL,
}) => {
  test.skip(baseURL !== "http://127.0.0.1:4173", "Uses local D1 fixtures");
  page.setDefaultTimeout(5000);
  const student = await browser.newPage({ baseURL });
  const advisor = await login(page, "demo-student-alt"),
    learner = await login(student, "demo-student");
  const program = "Program-" + Date.now();
  try {
    seed(`INSERT INTO sections VALUES('${program}','tenant_local_demo','fixture','${program}','${program}','now','now');
 INSERT INTO section_memberships VALUES('${program}','${program}','${learner}','learner','active','now','now');
 INSERT INTO advising_staff VALUES('${program}','${advisor}','lead');
 INSERT INTO advising_plans VALUES('${program}','${learner}','plan','Workshop','https://example.edu/workshop','2020-01-01',NULL);`);
    await page.goto("/");
    const enter = async (name: string) => {
      const button = page.getByRole("button", { name, exact: true });
      await expect(button).toBeEnabled();
      await button.press("Enter");
    };
    await enter("Advising · " + program);
    await page.locator(".advice summary").press("Enter");
    await page.getByRole("combobox", { name: "Rule", exact: true }).press("o");
    await enter("Preview rule");
    await expect(page.getByText("1 of 1 students match")).toBeVisible();
    await enter("Enable rule");
    await enter("Morgan Lee");
    await page.getByLabel("Due date").fill("2030-01-02");
    const action = page.getByRole("combobox", { name: "Action", exact: true });
    await action.press("f");
    await expect(action).toHaveValue("Follow up");
    await page.getByLabel(/Staff note/).fill("Sensitive referral");
    await enter("Save action");
    await expect(page.getByText("Action recorded")).toBeVisible();
    await action.press("r");
    await action.press("e");
    await action.press("l");
    await page.getByLabel(/Staff note/).fill("Internal only");
    await page.getByRole("combobox", { name: "Existing plan", exact: true }).press("w");
    await page.getByLabel("Student instructions").fill("Bring your revised worksheet");
    await enter("Preview instructions");
    const before = await student.request.post("/api/advising", { data: { action: "home" } });
    expect((await before.json()).tasks).toEqual([]);
    const preview = page.getByRole("region", { name: "Student preview" });
    await expect(preview).not.toContainText("Internal only");
    await expect(preview.getByRole("link", { name: "Workshop" })).toHaveAttribute(
      "href",
      "https://example.edu/workshop",
    );
    const exact = await preview.innerText();
    await enter("Release instructions");
    await expect(page.getByText("Instructions released")).toBeVisible();
    await student.goto("/");
    await expect(
      student.locator(".advice-message").filter({ hasText: "Bring your revised worksheet" }),
    ).toHaveText(exact, { useInnerText: true });
    await expect(student.locator("body")).not.toContainText("Sensitive referral");
    await student.getByRole("button", { name: "Report completion" }).press("Enter");
    await expect(student.getByText(/Reported complete on/)).toBeVisible();
    await enter("Back to queue");
    await enter("Refresh");
    await enter("Morgan Lee");
    await expect(page.getByText(/Student reported completion/)).toBeVisible();
  } finally {
    await student.close();
    seed(`DELETE FROM sections WHERE id='${program}' AND source_kind='fixture'`);
  }
});
