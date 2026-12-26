import { activeExam } from "./active-exam";
import axe from "axe-core";
import { expect, test } from "@playwright/test";

async function expectNoHorizontalOverflow(page: Parameters<typeof test>[0]["page"]): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
      ),
    )
    .toBe(true);
}

test("mobile home keeps primary navigation and entry actions visible", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");

  await expect(page.getByTestId("password-login-button")).toBeVisible();
  await expect(page.getByTestId("nav-link-assessments")).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.getByTestId("password-login-button").click();
  await page.getByTestId("institutional-login-button").click();
  await expect(page.getByTestId("signed-in-learner")).toHaveText("Morgan Lee");
  await expect(page.getByTestId("nav-link-home")).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test("tablet assessments workspace stays usable without horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto("/");
  await page.getByTestId("password-login-button").click();
  await page.getByTestId("institutional-login-button").click();
  await page.getByTestId("nav-link-assessments").click();

  await expect(page).toHaveURL(/\/assessments(?:\?[^#]*)?$/);
  await expect(page.getByTestId("assessment-new-button")).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.getByTestId("assessment-new-button").click();
  await expect(page.getByTestId("assessment-package-select")).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test("mobile exam navigation supports keyboard dismissal and retains assignment on reload and Back", async ({
  page,
}) => {
  const { assignmentId } = await activeExam(page, page.request, test.info().parallelIndex);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/analytics?exam=" + encodeURIComponent(assignmentId));
  const picker = page.getByTestId("exam-context");
  await expect(picker).toBeEnabled();
  const original = await picker.inputValue();
  expect(original).toBe(assignmentId);
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const roster = page.getByTestId("nav-link-roster");
  await expect(roster).toBeHidden();
  await menu.press("Enter");
  await expect(roster).toBeVisible();
  await roster.press("Escape");
  await expect(menu).toBeFocused();
  await expect(roster).toBeHidden();
  await menu.press("Space");
  await roster.press("Enter");
  await expect(page.getByRole("heading", { name: "Roster", exact: true })).toBeVisible();
  await expect(picker).toHaveValue(original);
  await expect(roster).toBeHidden();
  await page.goBack();
  await expect(page.getByTestId("analytics-page-title")).toBeVisible();
  await page.getByRole("link", { name: "Review exam" }).press("Enter");
  await expect(page).toHaveURL(/#exam-review$/);
  await page.reload();
  await expect(page.getByRole("region", { name: "Exam review" })).toBeVisible();
  await expect(picker).toHaveValue(original);
  await expectNoHorizontalOverflow(page);
});

test("instructor results reflow and remain accessible across exam tasks", async ({ page }) => {
  const { assignmentId } = await activeExam(page, page.request, test.info().parallelIndex);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/analytics?exam=" + encodeURIComponent(assignmentId));
  await page.addScriptTag({ content: axe.source });
  for (const [label, heading] of [
    ["Overview", "Analytics"],
    ["Review exam", "Exam review"],
    ["Follow-up", "Follow-up"],
    ["Performance report", "Performance report"],
  ]) {
    await page.getByRole("link", { name: label, exact: true }).click();
    await expect(page.getByRole("heading", { name: heading, exact: true, level: 1 })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    const issues = await page.evaluate(async () => {
      const runner = (window as Window & { axe: typeof axe }).axe;
      const result = await runner.run(document, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
      });
      return result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]);
    });
    expect(issues, label).toEqual([]);
  }
});
