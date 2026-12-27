import { test, expect } from "@playwright/test";
import { signInOutageStaff } from "./lab-outage-helpers";
import { api, tenantId, adminHeaders, seedRecoveryExam } from "./lab-recovery-fixture";

test("a coordinator follows a sitting, retains a stale handoff and returns to the filtered roster by keyboard", async ({
  page,
  request,
}) => {
  page.setDefaultTimeout(4500);
  const exam = await seedRecoveryExam(request);
  const learnerId = await signInOutageStaff(request, page.request);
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
    const wall = (n: number) => new Date(Date.now() + 60000 * n).toISOString().slice(0, 16);
    const schedule = await page.request.post(
      "/api/instructor/assignments/" + exam.assignmentId + "/schedule",
      {
        data: {
          action: "publish",
          plan: {
            zone: "UTC",
            originalId: "",
            gradePolicy: "",
            rooms: [
              {
                name: "North hall " + exam.assignmentId.slice(-6),
                instructions: "Private",
                capacity: 3,
                mode: "on-site",
                learners: [exam.learnerId],
                opens: wall(-5),
                lastStart: wall(15),
                close: "",
                supervisors: [],
              },
            ],
          },
        },
      },
    );
    expect(schedule.ok(), await schedule.text()).toBe(true);
    expect((await schedule.json()).published).toBe(true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/institution?examDay=" + wall(-5).slice(0, 10));
    const box = page.locator(".exam-day");
    const due = box.getByRole("button", { name: /Start due/ });
    await expect(due).toBeVisible();
    const start = Date.now();
    await due.press("Enter");
    await box
      .getByRole("button", { name: new RegExp("North hall " + exam.assignmentId.slice(-6)) })
      .first()
      .press("Enter");
    await expect(
      box.getByRole("heading", { name: new RegExp("North hall " + exam.assignmentId.slice(-6)) }),
    ).toBeFocused();
    console.info("Local filter to focused roster (ms)", Date.now() - start);
    await box.getByText("Open room incident", { exact: true }).press("Enter");
    await box.getByRole("combobox", { name: "Owner", exact: true }).first().selectOption(learnerId);
    await box
      .getByRole("combobox", { name: "Next action", exact: true })
      .first()
      .selectOption("Check attendance");
    await box.getByText("Open and acknowledge").press("Enter");
    await expect(box.getByText(/Sign-in ·/)).toBeVisible();
    await page.reload();
    await expect(
      box.getByRole("heading", { name: new RegExp("North hall " + exam.assignmentId.slice(-6)) }),
    ).toBeVisible();
    await expect(box.getByRole("combobox", { name: "Roster", exact: true })).toHaveValue(
      "Start due",
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    const status = box.getByRole("status");
    const initial = await status.innerText();
    const refreshed = Date.now();
    await expect(status).not.toHaveText(initial, { timeout: 21000 });
    await expect(status).toContainText("Updated");
    console.info("Local wait for automatic refresh (ms)", Date.now() - refreshed);
    await page.context().setOffline(true);
    await expect(box.getByRole("status")).toContainText("Stale counts");
    await expect(box.getByText("Open and acknowledge")).toBeDisabled();
    const file = page.waitForEvent("download");
    await box.getByText("Download handoff").press("Enter");
    expect((await file).suggestedFilename()).toContain("handoff");
    await page.context().setOffline(false);
    await expect(box.getByRole("status")).toContainText("Updated");
  } finally {
    await page.context().setOffline(false);
    await request.delete(grant, { headers: adminHeaders });
  }
});
