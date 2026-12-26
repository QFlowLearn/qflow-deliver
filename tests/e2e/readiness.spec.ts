import { supportsMedia, soundSample } from "../../apps/harbor-web/src/lib/device-check";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { activeExam } from "./active-exam";
test.describe.configure({ mode: "default" });
test("device readiness uses synthetic practice and a confirmed receipt without spending an attempt", async ({
  page,
  request,
}, { parallelIndex }) => {
  const { student, assignmentId, learnerAction } = await activeExam(page, request, parallelIndex);
  const check = student
    .locator("article")
    .filter({ has: learnerAction })
    .getByRole("button", { name: "Check this device" });
  const traffic: Promise<string>[] = [];
  student.on("response", (res) => {
    const url = res.url();
    if (
      url.includes("/api/bootstrap") ||
      url.includes("/readiness") ||
      url.includes("/api/attempts/") ||
      url.includes("/api/content/")
    ) {
      traffic.push(
        res.text().then((text) => url + " " + (res.request().postData() ?? "") + " " + text),
      );
    }
  });
  await check.press("Enter");
  const dialog = student.getByRole("dialog", { name: "Device check" });
  await expect(dialog).toContainText("Not checked");
  await student.evaluate((id) => {
    localStorage.removeItem("qflow.readiness.device." + id);
    // Exhaust this isolated browser context's actual storage quota.
    for (let size = 1024 * 1024; size > 0; size = Math.floor(size / 2)) {
      try {
        while (true) localStorage.setItem("fill-" + localStorage.length, "x".repeat(size));
      } catch (e) {
        if (!(e instanceof DOMException && e.name === "QuotaExceededError")) throw e;
      }
    }
  }, assignmentId);
  await dialog.getByRole("button", { name: "Check again" }).press("Enter");
  await expect(dialog.getByRole("status")).toContainText("Allow site storage");
  await expect(dialog.getByText("Start practice")).toBeDisabled();
  await dialog.getByText("Request help").press("Enter");
  await expect(dialog).toContainText("Help requested");
  const ref = (await dialog.innerText()).match(/Received · ([A-F0-9]{12})/)?.[1];
  expect(ref).toBeTruthy();
  const report = async () =>
    (await page.request.get("/api/instructor/assignments/" + assignmentId + "/readiness")).json();
  await expect.poll(async () => (await report()).rows[0].help).toBe(true);
  await student.evaluate(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith("fill-")) localStorage.removeItem(key);
  });
  await dialog.getByRole("button", { name: "Check again" }).press("Enter");
  await expect(dialog.getByText("Start practice")).toBeEnabled();
  await dialog.getByRole("button", { name: /blocked access tool/ }).press("Enter");
  await expect(dialog).toContainText("notified privately");
  const referred = (await report()).rows[0];
  expect(referred.accessReview).toContain("Arrange alternative");
  const approved = await page.request.post(
    "/api/instructor/assignments/" + assignmentId + "/readiness",
    { data: { learnerId: referred.id, reason: "Accessible workstation in room 2" } },
  );
  expect(approved.ok()).toBe(true);
  await dialog.getByRole("button", { name: "Check again" }).press("Enter");
  await expect(dialog).toContainText("Alternative");
  await dialog.getByText("Start practice").press("Enter");
  await expect(student.getByTestId("delivery-state")).toHaveText("active");
  await expect(student.getByTestId("attempt-id")).toHaveText(/^practice_/);
  await expect(student.locator("body")).not.toContainText("Thomas Jefferson");
  await student.getByRole("button", { name: "Get help", exact: true }).press("Enter");
  const help = student.getByRole("dialog", { name: "Exam help" });
  await expect(help).toContainText("Received · " + ref);
  await help.getByRole("button", { name: "Close" }).press("Enter");
  await student.getByRole("radio", { name: /Circle/ }).press("Space");
  await expect(student.getByTestId("next-item-button")).toBeEnabled();
  await student.getByTestId("next-item-button").press("Enter");
  await expect(student.getByTestId("previous-item-button")).toBeEnabled();
  await student.getByTestId("previous-item-button").press("Enter");
  await expect(student.getByRole("radio", { name: /Circle/ })).toBeChecked();
  await student.getByTestId("next-item-button").click();
  await student.getByRole("radio", { name: /I reviewed my answer/ }).press("Space");
  expect((await report()).rows[0].status).toBe("In progress");
  await student.route("**/api/attempts/**/events", (route) =>
    route.request().postDataJSON()?.type === "submit.requested" ? route.abort() : route.continue(),
  );
  await expect(student.getByTestId("submit-attempt-button")).toBeEnabled();
  await student.getByTestId("submit-attempt-button").press("Enter");
  await expect(student.getByTestId("pending-event-count")).toHaveText("1");
  expect((await report()).rows[0].status).toBe("In progress");
  await student.unroute("**/api/attempts/**/events");
  await student.context().setOffline(true);
  await student.context().setOffline(false);
  await expect(student.getByText(/Practice receipt/)).toBeVisible();
  const cache = await student.evaluate(async () => {
    const data = [JSON.stringify(sessionStorage), JSON.stringify(localStorage)];
    for (const name of await caches.keys()) {
      const store = await caches.open(name);
      for (const req of await store.keys())
        data.push(req.url, (await (await store.match(req))?.text()) ?? "");
    }
    return data.join(" ");
  });
  const inspected = [cache, ...(await Promise.all(traffic))].join(" ");
  expect(inspected).toContain("practice_");
  expect(inspected).not.toMatch(
    /Thomas Jefferson|Opening Warmup|qti-correct-response|qti-response-processing|DATA-04/,
  );
  await student.getByText("Return home").click();
  await student.reload();
  await expect(learnerAction).toHaveText("Start Assessment");
  await check.press("Enter");
  await expect(dialog).toContainText("Ready");
  expect((await report()).rows[0].accessReview).toContain("Practice received");
  expect((await report()).rows[0].status).toBe("Ready");
  await page.getByTestId("nav-link-roster").click();
  await page.getByRole("button", { name: "Device readiness" }).click();
  const staff = page.getByRole("dialog", { name: "Device readiness" });
  await expect(staff).toContainText("1 of 1 ready");
  await staff.getByLabel("Status").selectOption("Ready");
  const download = page.waitForEvent("download");
  await staff.getByText("Export CSV").click();
  const csv = readFileSync(await (await download).path(), "utf8");
  expect(csv).toContain("Morgan Lee");
  expect(csv).not.toContain("Thomas Jefferson");
});

test("a blank practice receipt does not verify a device or prevent a graded launch", async ({
  page,
  request,
}, { parallelIndex }) => {
  const { student, learnerAction } = await activeExam(page, request, parallelIndex);
  const check = student
    .locator("article")
    .filter({ has: learnerAction })
    .getByRole("button", { name: "Check this device" });
  await check.click();
  const dialog = student.getByRole("dialog", { name: "Device check" });
  await dialog.getByText("Start practice").click();
  await student.getByTestId("next-item-button").click();
  await student.getByTestId("submit-attempt-button").click();
  await expect(student.getByText(/Practice receipt/)).toBeVisible();
  await student.getByText("Return home").click();
  await check.click();
  await expect(dialog.getByRole("status")).toContainText("Needs attention");
  await dialog.getByRole("button", { name: "Close" }).click();
  await learnerAction.click();
  await expect(student.getByText("Thomas Jefferson", { exact: true })).toBeVisible();
});

test("checks required formats with the browser and plays the synthetic sample without an exam asset", async ({
  page,
}) => {
  expect(await page.evaluate(supportsMedia, { audio: ["audio/mpeg"], video: ["video/webm"] })).toBe(
    true,
  );
  expect(await page.evaluate(supportsMedia, { audio: ["audio/x-unsupported"], video: [] })).toBe(
    false,
  );
  expect(await page.evaluate(supportsMedia, { audio: [], video: ["video/x-unsupported"] })).toBe(
    false,
  );
  const sample = await page.evaluate(soundSample);
  await page.setContent("<audio controls></audio>");
  await page.locator("audio").evaluate(async (audio: HTMLAudioElement, src) => {
    audio.src = src;
    await audio.play();
  }, sample);
  await expect
    .poll(() => page.locator("audio").evaluate((audio: HTMLAudioElement) => audio.ended))
    .toBe(true);
});
