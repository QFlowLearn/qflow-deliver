import { test, expect } from "@playwright/test";
import { signInOutageStaff } from "./lab-outage-helpers";
import { api, tenantId, adminHeaders, seedRecoveryExam } from "./lab-recovery-fixture";

test("institution setup requires an administrator and never presents an unverified course as connected", async ({
  page,
  request,
}) => {
  const exam = await seedRecoveryExam(request);
  const learnerId = await signInOutageStaff(request, page.request);
  const path = "/api/institution/integrations";
  const status = () => page.request.post(path, { data: { operation: "overview" } });
  expect((await status()).status()).toBe(403);
  const grant = api + "/internal/staff/grants/" + crypto.randomUUID();
  expect(
    (
      await request.put(grant, {
        headers: adminHeaders,
        data: { tenantId, learnerId, role: "tenant-administrator", assignmentId: null },
      })
    ).status(),
  ).toBe(200);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/institution");
    await page.getByRole("button", { name: "Integrations", exact: true }).click();
    await page
      .getByRole("combobox", { name: "Assessment", exact: true })
      .selectOption(exam.assignmentId);
    await expect(
      page.getByText("Open QFlow from the course as an instructor first."),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Preview enrollment" })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  } finally {
    expect((await request.delete(grant, { headers: adminHeaders })).status()).toBe(200);
  }
  expect((await status()).status()).toBe(403);
});
