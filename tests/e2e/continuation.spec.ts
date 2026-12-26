import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test, expect, chromium } from "@playwright/test";
import { activeExam } from "./active-exam";

async function packageInventory() {
  return new Promise<{ extractable: boolean; encrypted: boolean; keys: string[] }[]>(
    (resolve, reject) => {
      const db = indexedDB.open("delivery-continuation");
      db.onerror = () => reject(db.error ?? new Error("Cannot open form store"));
      db.onsuccess = () => {
        const records = db.result.transaction("forms").objectStore("forms").getAll();
        records.onsuccess = () => {
          db.result.close();
          resolve(
            records.result.map((r) => ({
              extractable: r.key.extractable,
              encrypted: r.cipher instanceof ArrayBuffer,
              keys: Object.keys(r).sort(),
            })),
          );
        };
        records.onerror = () => reject(records.error ?? new Error("Cannot inspect form store"));
      };
    },
  );
}

test("a prepared form reopens offline, locks a local finish and reconciles one receipt", async ({
  baseURL,
  request,
}, info) => {
  const profile = await mkdtemp(join(tmpdir(), "continuation-"));
  const start = (offline = false) =>
    chromium.launchPersistentContext(profile, { baseURL, offline });
  let context = await start();
  try {
    const page = await context.newPage();
    // Chromium's actual durable storage grant for the dedicated test profile.
    const browserSession = await context.newCDPSession(page);
    await browserSession.send("Browser.setPermission", {
      permission: { name: "persistent-storage" },
      setting: "granted",
      origin: baseURL,
    });

    const { student, learnerAction, assignmentId } = await activeExam(
      page,
      request,
      info.parallelIndex,
      16,
      7200,
      true,
    );
    const endpoint = "/api/instructor/assignments/" + assignmentId + "/continuation";
    const report = async () => (await request.get(endpoint)).json();
    await page.getByRole("button", { name: "Offline delivery" }).click();
    const plan = page.getByRole("dialog", { name: "Offline delivery" });
    await expect(plan.getByText("Connected delivery", { exact: true }).first()).toBeVisible();
    await plan.locator("select").first().selectOption("continue");
    await plan
      .getByLabel("Supervised recovery instructions")
      .fill("Keep workstation with room lead.");
    await expect(plan.getByRole("alert")).toHaveCount(0);
    await plan.getByRole("button", { name: "Save delivery policy" }).click();
    await expect(plan).toContainText("1 outstanding");
    await learnerAction.click();
    const assets = "**/api/content/assets/**";
    await student.route(assets, (r) => r.fulfill({ status: 404 }));
    await student.getByRole("button", { name: "Prepare for offline use" }).click();
    await expect(student.locator(".continuation-panel")).toContainText("Missing image");
    expect((await report()).rows[0].prepared).toBeNull();
    await student.unroute(assets);
    const prepared = student.waitForRequest((r) => r.url().endsWith("/api/student/continuation"));
    await student.getByRole("button", { name: "Prepare for offline use" }).click({ timeout: 8000 });
    await expect(student.locator(".continuation-panel")).toContainText("Prepared on this device", {
      timeout: 12000,
    });
    expect((await report()).rows[0].prepared).toBeTruthy();
    expect(await student.evaluate(packageInventory)).toEqual([
      { extractable: false, encrypted: true, keys: ["cipher", "expiry", "iv", "key"] },
    ]);
    expect(
      await student.evaluate(async () =>
        (await (await caches.open("delivery-shell-v1")).keys()).some((r) =>
          new URL(r.url).pathname.startsWith("/api/"),
        ),
      ),
    ).toBe(false);
    await expect(student.getByAltText("District map")).toHaveCount(0);
    const body = (await prepared).postDataJSON();
    expect(
      (
        await student.request.post("/api/student/continuation", {
          data: { ...body, device: "other-device" },
        })
      ).status(),
    ).toBe(409);
    expect(
      (
        await student.request.post("/api/student/continuation", { data: { ...body, count: 1 } })
      ).status(),
    ).toBe(409);
    expect(
      (
        await student.request.post("/api/student/continuation", {
          data: { ...body, version: "superseded" },
        })
      ).status(),
    ).toBe(403);
    const url = student.url();
    const timer = await student.getByRole("timer").innerText();
    await context.setOffline(true);
    await student.getByTestId("item-progress-step").nth(13).click();
    await expect(student.getByTestId("current-item-position")).toHaveText("Question 14 of 16");
    await expect(student.getByAltText("District map")).toHaveJSProperty("naturalWidth", 1);
    await student.getByText("George Washington", { exact: true }).click();
    await expect(student.getByRole("radio", { name: /George Washington/ })).toBeChecked();
    await expect(student.getByTestId("local-questions")).toContainText("14");
    await student.getByTestId("item-progress-step").nth(2).click();
    await expect(student.getByTestId("current-item-position")).toHaveText("Question 3 of 16");
    const draft = "Abraham Lincoln. ".repeat(240).trim();
    await student.locator("textarea").first().fill(draft, { timeout: 4000 });
    await expect(student.getByTestId("local-questions")).toContainText(/3, 14/);
    await student.close();
    await context.close();
    context = await start(true);
    const restored = await context.newPage();
    const startup = await restored.goto(url);
    expect(startup?.fromServiceWorker()).toBe(true);
    await expect(restored.getByTestId("current-item-position")).toHaveText("Question 3 of 16");
    await expect(restored.locator("textarea").first()).toHaveValue(draft);
    await restored.locator("textarea").first().fill("Abraham Lincoln");
    await expect(restored.getByRole("timer")).not.toHaveText(timer);
    await restored.getByTestId("item-progress-step").nth(13).click();
    await expect(restored.getByRole("radio", { name: /George Washington/ })).toBeChecked();
    await expect(restored.getByAltText("District map")).toHaveJSProperty("naturalWidth", 1);
    await restored.getByTestId("item-progress-step").nth(15).click();
    await expect(restored.getByTestId("current-item-position")).toHaveText("Question 16 of 16");
    await restored.getByTestId("submit-attempt-button").click();
    await expect(restored.locator(".continuation-panel")).toContainText("Finished on this device");
    const local = await restored.locator(".continuation-panel").textContent();
    expect((await report()).rows[0].receipt).toBeNull();
    await restored.close();
    await context.close();
    context = await start(true);
    const final = await context.newPage();
    const restart = await final.goto(url);
    expect(restart?.fromServiceWorker()).toBe(true);
    await expect(final.getByTestId("submission-state")).toHaveText("pending");
    await expect(final.locator(".continuation-panel")).toHaveText(local!);
    await context.setOffline(false);
    await expect(final.getByTestId("submission-state")).toHaveText("confirmed", { timeout: 20000 });
    await expect.poll(async () => (await report()).rows[0].result, { timeout: 30000 }).toBeTruthy();
    await expect.poll(() => final.evaluate(packageInventory)).toEqual([]);
    const row = (await report()).rows[0];
    expect(row.receipt).toBeTruthy();
    await final.getByRole("button", { name: "View results" }).click();
    await expect(final.getByTestId("latest-submitted-score")).toHaveText("2 / 16");
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test("the connected control scores the same shuffled choice, written answer and omissions", async ({
  page,
  request,
}, info) => {
  const { student, learnerAction } = await activeExam(
    page,
    request,
    info.parallelIndex,
    16,
    7200,
    true,
  );
  await learnerAction.click();
  const steps = student.getByTestId("item-progress-step");
  await steps.nth(13).click();
  await expect(student.getByAltText("District map")).toHaveJSProperty("naturalWidth", 1);
  await student.getByText("George Washington", { exact: true }).click();
  await expect(student.getByText(/Server checkpoints/)).toContainText("14");
  await steps.nth(2).click();
  await student.locator("textarea").first().fill("Abraham Lincoln");
  await expect(student.getByText(/Server checkpoints/)).toContainText("3, 14");
  await steps.nth(15).click();
  await expect(student.getByTestId("current-item-position")).toHaveText("Question 16 of 16");
  await student.getByTestId("submit-attempt-button").click();
  await student.getByRole("button", { name: "View results" }).click();
  await expect(student.getByTestId("latest-submitted-score")).toHaveText("2 / 16", {
    timeout: 30000,
  });
});
