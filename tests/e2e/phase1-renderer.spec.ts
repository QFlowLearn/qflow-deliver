import { readFileSync } from "node:fs";
import path from "node:path";

import JSZip from "jszip";
import type { APIRequestContext } from "@playwright/test";
import { expect, test } from "@playwright/test";

const workerOrigin = "http://127.0.0.1:8787";
const fixtureRoot = path.resolve(process.cwd(), "tests/fixtures/qti/basic-assessment");

async function createFixturePackage(adaptive = false): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("imsmanifest.xml", readFileSync(path.join(fixtureRoot, "imsmanifest.xml"), "utf8"));
  zip.file(
    "items/item-1.xml",
    adaptive
      ? readFileSync(path.join(fixtureRoot, "../adaptive-feedback.xml"), "utf8")
      : readFileSync(path.join(fixtureRoot, "items/item-1.xml"), "utf8").replace(
          "  <qti-item-body>",
          `  <qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier"/>
  <qti-stylesheet href="styles/item.css" type="text/css"/>
  <qti-item-body>`,
        ),
  );
  zip.file(
    "assets/stimulus.svg",
    readFileSync(path.join(fixtureRoot, "assets/stimulus.svg"), "utf8"),
  );
  zip.file(
    "items/styles/item.css",
    readFileSync(path.join(fixtureRoot, "assets/item.css"), "utf8"),
  );

  return zip.generateAsync({ type: "nodebuffer" });
}

async function publishFixture(
  request: APIRequestContext,
  seed: string,
  adaptive = false,
): Promise<{ assessmentVersionId: string }> {
  const response = await request.post(`${workerOrigin}/internal/publish?assessmentSlug=${seed}`, {
    headers: {
      "content-type": "application/zip",
      "x-harbor-package-name": "basic-assessment.zip",
      "x-harbor-tenant-id": `tenant_${seed}`,
    },
    data: await createFixturePackage(adaptive),
  });
  expect(response.status()).toBe(201);

  return response.json() as Promise<{ assessmentVersionId: string }>;
}

test("Harbor renders the first published item through the retained QTI adapter and worker-gated assets", async ({
  page,
  request,
}, testInfo) => {
  const seed = `phase1-renderer-${testInfo.parallelIndex}-${Date.now()}`;
  const published = await publishFixture(request, seed);

  const requestedUrls: string[] = [];
  page.on("request", (value) => {
    requestedUrls.push(value.url());
  });

  await page.goto(`/?mode=preview&assessmentVersionId=${published.assessmentVersionId}`);

  await expect(page.getByText("What is 2 + 2?")).toBeVisible();
  await expect(page.locator(".qti3-item-prompt")).toHaveCSS("font-weight", "700");
  await expect(page.locator(".qti3-item-prompt")).toHaveCSS("letter-spacing", "1px");
  await expect(page.locator("img[alt='Decorative Harbor stimulus']")).toBeVisible();
  await expect
    .poll(() => requestedUrls.some((url) => url.includes("/api/content/assets/")))
    .toBe(true);
  expect(requestedUrls.some((url) => url.includes("/package/") || url.endsWith(".zip"))).toBe(
    false,
  );
});

test("persists one resumable renderer checkpoint and restores it after reload", async ({
  page,
  request,
}, testInfo) => {
  const itemStateWriteCountKey = "harbor.e2e.itemStateWriteCount";
  await page.addInitScript((storageKey) => {
    const descriptor = Object.getOwnPropertyDescriptor(IDBObjectStore.prototype, "put");
    if (!descriptor || typeof descriptor.value !== "function")
      throw new Error("IndexedDB put is unavailable");
    // SAFETY: this native descriptor is callable and is invoked below with its actual object-store receiver.
    const originalPut = descriptor.value as IDBObjectStore["put"];
    Object.defineProperty(IDBObjectStore.prototype, "put", {
      configurable: true,
      writable: true,
      value(this: IDBObjectStore, record: unknown, key?: IDBValidKey) {
        if (this.name === "item-states") {
          const currentCount = Number.parseInt(
            window.sessionStorage.getItem(storageKey) ?? "0",
            10,
          );
          window.sessionStorage.setItem(storageKey, String(currentCount + 1));
        }

        return key === undefined
          ? originalPut.call(this, record)
          : originalPut.call(this, record, key);
      },
    });
  }, itemStateWriteCountKey);

  const published = await publishFixture(
    request,
    `phase1-item-state-recovery-${testInfo.parallelIndex}-${Date.now()}`,
  );
  await page.goto(`/?mode=preview&assessmentVersionId=${published.assessmentVersionId}`);
  const initialAttemptId = await page.getByTestId("attempt-id").textContent();
  expect(initialAttemptId).toBeTruthy();
  const answer = page.getByRole("radio", { name: "B. 4" });
  await expect(answer).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate((storageKey) => {
        return Number.parseInt(window.sessionStorage.getItem(storageKey) ?? "0", 10);
      }, itemStateWriteCountKey),
    )
    .toBeGreaterThanOrEqual(1);
  await page.evaluate(
    (storageKey) => window.sessionStorage.setItem(storageKey, "0"),
    itemStateWriteCountKey,
  );

  await expect(page.getByRole("button", { name: "Save answer" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Choice", exact: true })).toHaveCount(0);
  await answer.click();
  await expect(page.getByTestId("response-save-status")).toContainText("Server confirmed");
  await expect(page.getByTestId("replay-status")).toContainText(
    "Durable receipts now cover sequence",
  );
  await expect
    .poll(() =>
      page.evaluate((storageKey) => {
        return Number.parseInt(window.sessionStorage.getItem(storageKey) ?? "0", 10);
      }, itemStateWriteCountKey),
    )
    .toBe(1);

  await page.reload();

  await expect(page.getByTestId("attempt-id")).toHaveText(initialAttemptId ?? "");
  await expect(answer).toBeChecked();
});

test("reports a rejected UI task through the browser error channel", async ({ page }) => {
  await page.goto("/");
  const reported = page.waitForEvent("pageerror");
  await page.evaluate(async () => {
    const moduleUrl = "/src/lib/ui-errors.ts";
    const uiModule: unknown = await import(moduleUrl);
    if (
      !uiModule ||
      typeof uiModule !== "object" ||
      !("reportUiError" in uiModule) ||
      typeof uiModule.reportUiError !== "function"
    )
      throw new Error("UI error reporter is unavailable");
    await Promise.reject(new Error("Unexpected UI task failure")).catch((error: unknown) => {
      uiModule.reportUiError(error);
    });
  });
  expect((await reported).message).toBe("Unexpected UI task failure");
});

test("releases adaptive feedback only on submission and restores it on reload", async ({
  page,
  request,
}) => {
  const published = await publishFixture(request, "adaptive-feedback-" + Date.now(), true);
  await page.goto(`/?mode=preview&assessmentVersionId=${published.assessmentVersionId}`);
  const hint = page.getByText("Try again with the next hint.");
  const answer = page.getByRole("radio", { name: "A. 3" });
  const submit = page.getByRole("button", { name: "Submit answer" });
  await expect(page.getByRole("toolbar", { name: "Question navigator" })).toHaveCount(0);
  await expect(page.getByTestId("previous-item-button")).toHaveCount(0);
  await expect(page.getByTestId("next-item-button")).toHaveCount(0);
  await answer.check();
  await expect(page.getByTestId("response-save-status")).toContainText("Server confirmed");
  await expect(hint).toHaveCount(0);
  await submit.click();
  await expect(hint).toBeVisible();
  await expect(answer).toBeChecked();
  await page.reload();
  await expect(hint).toBeVisible();
  await expect(answer).toBeChecked();

  const correct = page.getByText("That is correct.");
  await expect(correct).toHaveCount(0);
  await page.getByRole("radio", { name: "B. 4" }).check();
  await submit.click();
  await expect(correct).toBeVisible();
  await expect(correct).toHaveClass(/harbor-adaptive-feedback--correct/);
  await expect(answer).toBeDisabled();
  await expect(submit).toHaveCount(0);
  await expect(hint).toHaveCount(0);
  await page.getByRole("button", { name: "Finish assessment" }).click();
  await expect(page.getByTestId("submission-state")).toHaveText("confirmed");
  await expect(page.getByTestId("submitted-score-label")).toHaveText("1 / 1", { timeout: 20000 });
  await page.getByRole("button", { name: "View results" }).click();
  await expect(page.getByTestId("latest-submitted-score")).toHaveText("1 / 1");
  const review = page.getByRole("region", { name: "Answer feedback" });
  await expect(review.getByText("What is 2 + 2?")).toBeVisible();
  await expect(review.locator("dd")).toHaveText("4");
  await expect(review.getByText("Correct answer")).toHaveCount(0);
  await expect(page.getByTestId("nav-link-assessments")).toHaveCount(0);
});

test("shows adaptive feedback when an offline answer is accepted on reconnect", async ({
  page,
  request,
}) => {
  const published = await publishFixture(request, "adaptive-reconnect-" + Date.now(), true);
  await page.goto(`/?mode=preview&assessmentVersionId=${published.assessmentVersionId}`);
  const hint = page.getByText("Try again with the next hint.");
  await page.getByRole("radio", { name: "A. 3" }).check();
  await expect(page.getByTestId("response-save-status")).toContainText("Server confirmed");
  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Submit answer" }).click();
  await expect(page.getByTestId("pending-event-count")).toHaveText("1");
  await expect(hint).toHaveCount(0);
  await page.context().setOffline(false);
  await expect(hint).toBeVisible();
  await expect(page.getByTestId("pending-event-count")).toHaveText("0");
});
