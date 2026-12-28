import { expect, test } from "@playwright/test";
import { signInOutageStaff } from "./lab-outage-helpers";
import { api, adminHeaders, seedRecoveryExam, tenantId, password } from "./lab-recovery-fixture";
test.use({ hasTouch: true });
test("compare figures without altering source coordinates", async ({ page, request, browser }) => {
  const exam = await seedRecoveryExam(request, undefined, "visual");
  page.setDefaultTimeout(6500);
  await page.request.post("/api/auth/password/login", {
    data: { tenantId, usernameOrEmail: exam.username, password },
  });
  await page.goto("/");
  await page.getByTestId("student-assessment-action-" + exam.assignmentId).click();
  const view = page.locator("[data-figure-viewer]");
  await expect(view).toBeVisible();
  await expect(view.getByText("Unlink views")).toBeVisible();
  const image = view.locator(".qti3-point-surface img");
  await image.click();
  await expect(view).toContainText(/Selected · 1[12]\d\d [78]\d\d/);
  await view.getByLabel("Zoom in · After").click();
  await image.tap({ position: { x: 100, y: 100 } });
  await expect(view).toContainText(/Selected · [1-4]\d\d [1-4]\d\d/);
  await view.getByText("Reset view").click();
  await view.getByText("Set coordinates").click();
  await view.getByLabel("Point X").fill("1200");
  await view.getByLabel("Point Y").fill("800");
  await view.getByText("Place point").click();
  await expect(view).toContainText("Selected · 1200 800");
  await view.getByLabel("Zoom in · After").click();
  await expect(view.getByText("200%")).toHaveCount(2);
  await view.getByText("Practice ruler").click();
  for (const [x, y] of [
    [0, 0],
    [300, 400],
  ]) {
    await view.getByLabel("Ruler X").fill(String(x));
    await view.getByLabel("Ruler Y").fill(String(y));
    await view.getByText("Mark", { exact: true }).click();
  }
  await expect(view).toContainText("50.00 mm");
  await view.getByText("Clear marks").click();
  await view.getByText("Finish measuring").click();
  await view.getByText("Reset view").click();
  await expect(view).toContainText("Selected · 1200 800");
  const point = view.locator(".qti3-point-surface");
  await point.press("ArrowRight");
  await point.press("Enter");
  await expect(view).toContainText("Selected · 1201 800");
  await view.getByText("Undo selection").click();
  await expect(view).toContainText("Selected · 1200 800");
  await expect(page.getByTestId("response-save-status")).toContainText("Server confirmed", {
    timeout: 8000,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(view).toContainText("Selected · 1200 800");
  expect(await page.locator("body").ariaSnapshot()).not.toMatch(
    /1100,700|correct response|mapped-value/i,
  );
  await expect(view.locator(".qti3-point-marker")).toHaveCount(1);
  const attempt = await page.getByTestId("attempt-id").textContent();
  const other = await browser.newPage({ baseURL: "http://127.0.0.1:4175" });
  const invigilator = await browser.newContext();
  try {
    await other.request.post("/api/auth/password/login", {
      data: { tenantId, usernameOrEmail: exam.username, password },
    });
    await other.goto("/");
    const open = other.getByTestId("student-assessment-action-" + exam.assignmentId);
    await open.click();
    const code = await other
      .getByTestId("replacement-workstation-code")
      .textContent({ timeout: 5000 });
    await signInOutageStaff(request, invigilator.request, exam.assignmentId);
    const transferred = await invigilator.request.post(
      api + "/api/instructor/attempts/" + attempt + "/actions",
      {
        data: {
          actionId: crypto.randomUUID(),
          type: "transfer-workstation",
          identityVerified: true,
          effectiveAt: new Date().toISOString(),
          clientSessionId: code,
          reason: "Replacement display after identity check",
        },
      },
    );
    expect(transferred.status(), await transferred.text()).toBe(200);
    await open.click();
    await expect(other.locator("[data-figure-viewer]")).toContainText("Selected · 1200 800");
    await other.getByTestId("submit-attempt-button").click();
    await other.getByRole("button", { name: "View results" }).click();
    await expect(other.getByText("1200 800", { exact: true })).toBeVisible();
  } finally {
    await other.close();
    await invigilator.close();
  }
  const staff = await browser.newContext();
  try {
    const learnerId = await signInOutageStaff(request, staff.request);
    const grant = await request.put(api + "/internal/staff/grants/" + crypto.randomUUID(), {
      headers: adminHeaders,
      data: { tenantId, learnerId, role: "scorer", assignmentId: exam.assignmentId },
    });
    expect(grant.ok()).toBeTruthy();
    const path = api + "/api/instructor/assignments/" + exam.assignmentId + "/exam-review";
    expect((await page.request.get(path)).ok()).toBe(false);
    await expect
      .poll(async () => {
        const response = await staff.request.get(path);
        return (await response.json()).items?.[0]?.analysis?.fullCreditCount;
      })
      .toBe(1);
    const review = await (await staff.request.get(path)).json();
    expect(review.items[0].visual).toBe(true);
    const url = path + "?figure=" + encodeURIComponent(review.items[0].analysis.itemId);
    const figure = await (await staff.request.get(url)).json();
    expect(figure).toMatchObject({
      width: 2400,
      height: 1600,
      answers: [["1200 800"]],
      href: "after.png",
    });
    expect((await staff.request.get(url + "&asset=other")).ok()).toBe(false);
    const response = await staff.request.get(url + "&asset=" + encodeURIComponent(figure.asset));
    expect(response.headers()["content-type"]).toBe("image/png");
  } finally {
    await staff.close();
  }
});
