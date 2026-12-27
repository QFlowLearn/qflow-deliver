import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import JSZip from "jszip";
import { xml, createFixedOrderPackage } from "../fixtures/qti/fixed-order-fixture";

const origin = "http://127.0.0.1:8787";
for (const mode of ["shared", "staged"]) {
  const width = mode === "staged" ? 320 : 390;
  test(`uses ${mode} group at narrow width by keyboard`, async ({ page, request }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const seed = `groups-${mode}-${testInfo.parallelIndex}-${Date.now()}`;
    const pack = await JSZip.loadAsync(
      await createFixedOrderPackage(
        readFileSync("tests/fixtures/qti/basic-assessment/items/item-1.xml", "utf8"),
        readFileSync("tests/fixtures/qti/basic-assessment/assets/stimulus.svg", "utf8"),
        xml
          .replaceAll('shuffle="true"', 'shuffle="false"')
          .replace(' fixed="true"', "")
          .replace('navigation-mode="linear"', 'navigation-mode="nonlinear"'),
      ),
    );
    const prefix =
      "qflow-group-" + crypto.randomUUID() + "_1_" + crypto.randomUUID() + "_" + mode + "_";
    for (const [n, id] of ["A", "B"].entries()) {
      const path = "items/" + id + ".xml";
      pack.file(
        path,
        (await pack.file(path)!.async("string")).replace(
          "<qti-item-body>",
          '<qti-item-body><div class="' +
            prefix +
            (n + 1) +
            '_2"><p>Passage</p><img src="../assets/stimulus.svg" alt="Shared figure"/>' +
            (n
              ? "<p>Later result 83741</p>"
              : "<table><caption>Quarterly data</caption><tr><th scope='col'>Quarter</th><th scope='col'>Sales</th></tr><tr><td>Q1</td><td>312</td></tr></table>") +
            "</div>",
        ),
      );
    }
    const published = await request.post(`${origin}/internal/publish?assessmentSlug=${seed}`, {
      headers: {
        "content-type": "application/zip",
        "x-harbor-package-name": "fixed-order.zip",
        "x-harbor-tenant-id": `tenant_${seed}`,
      },
      data: await pack.generateAsync({ type: "nodebuffer" }),
    });
    expect(published.status(), await published.text()).toBe(201);
    const version: unknown = await published.json();
    if (
      !version ||
      typeof version !== "object" ||
      !("assessmentVersionId" in version) ||
      typeof version.assessmentVersionId !== "string"
    )
      throw new Error("Published version is invalid");
    const delivered: string[] = [];
    page.on("response", (res) => {
      if (res.url().includes("/api/") && res.headers()["content-type"]?.includes("json"))
        res
          .text()
          .then((t) => delivered.push(t))
          .catch(() => {});
    });
    await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
    await page.goto(`/?mode=preview&assessmentVersionId=${version.assessmentVersionId}`);
    await expect(page.getByTestId("current-item-position")).toHaveText("Question 1 of 9");
    const attemptId = await page.getByTestId("attempt-id").textContent();
    if (!attemptId) throw new Error("Attempt identity is missing");

    const answer = page.getByRole("radio", { name: "B. 4" });
    if (mode === "staged") {
      await expect(page.getByRole("cell", { name: "312" }).first()).toBeVisible();
      expect(await page.locator("body").ariaSnapshot()).not.toContain("83741");
      expect(delivered.join(" ")).not.toContain("83741");
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      await answer.press("Space");
      await expect(answer).toBeChecked();
    } else await answer.check();
    await expect(page.getByText("Later result")).toHaveCount(0);
    await page.getByRole("button", { name: /Enlarge.*Shared figure/ }).press("Enter");
    await page.getByRole("button", { name: "Zoom in" }).press("Enter");
    await expect(page.getByText("200%", { exact: true })).toBeVisible();
    const next = page.getByTestId("next-item-button");
    if (mode === "staged") {
      await expect(next).toBeEnabled();
      await expect(next).toHaveText("Submit answer and continue");
      await Promise.all([
        page.waitForEvent("dialog").then((dialog) => dialog.dismiss()),
        next.press("Enter"),
      ]);
      await expect(answer).toBeChecked();
      await expect(page.getByTestId("current-item-id")).toHaveText("A");
      page.once("dialog", (dialog) => dialog.accept());
    }
    await next.press("Enter");
    await expect(page.getByTestId("current-item-id")).toHaveText("B");
    await expect(page.getByText("Later result").first()).toBeVisible();
    await expect(page.locator(".group-progress [tabindex]").first()).toBeFocused();
    const previous = page.getByTestId("previous-item-button");
    if (mode === "shared") {
      await expect(page.getByText("200%", { exact: true })).toBeVisible();
      await previous.press("Enter");
      await expect(page.getByTestId("current-item-id")).toHaveText("A");
      await expect(answer).toBeChecked();
    } else {
      await page.reload();
      await expect(page.getByTestId("attempt-id")).toHaveText(attemptId);
      await expect(page.getByTestId("current-item-id")).toHaveText("B");
      await expect(previous).toBeDisabled();
    }
  });
}

test("Author approved quarterly chart discloses revised data only after both commitments", async ({
  page,
  request,
}) => {
  const seed = "reviewed-chart-" + Date.now();
  await page.setViewportSize({ width: 320, height: 850 });
  const bytes = Buffer.from(
    readFileSync("tests/fixtures/qti/reviewed-chart.zip.b64", "utf8"),
    "base64",
  );
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(
    "1cc076cbbdecc0b5cf542dda011f65bb14733c3ddc15faf48365e34137a97f84",
  );
  const published = await request.post(`${origin}/internal/publish?assessmentSlug=${seed}`, {
    headers: {
      "content-type": "application/zip",
      "x-harbor-package-name": "reviewed.zip",
      "x-harbor-tenant-id": `tenant_${seed}`,
    },
    data: bytes,
  });
  expect(published.status(), await published.text()).toBe(201);
  const version: unknown = await published.json();
  if (
    !version ||
    typeof version !== "object" ||
    !("assessmentVersionId" in version) ||
    typeof version.assessmentVersionId !== "string"
  )
    throw new Error("Published version is invalid");
  const delivered: string[] = [];
  page.on("response", (res) => {
    if (res.url().includes("/api/") && res.headers()["content-type"]?.includes("json"))
      res
        .text()
        .then((t) => delivered.push(t))
        .catch(() => {});
  });
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await page.goto(`/?mode=preview&assessmentVersionId=${version.assessmentVersionId}`);

  const position = page.getByTestId("current-item-position");
  for (let n = 1; n <= 5; n++) {
    await expect(position).toHaveText("Question " + n + " of 6");
    const tree = await page.locator("body").ariaSnapshot();
    expect(tree).not.toContain("Revised figures");
    expect(delivered.join("")).not.toContain("Revised figures");
    await expect(page.getByText("Revised figures")).toHaveCount(0);
    if (n >= 4) {
      await expect(page.getByRole("cell", { name: "68" }).first()).toBeVisible();
      expect(tree).toContain("Quarterly revenue in USD");
      expect(tree).toContain("USD");
      expect(tree).not.toContain("chart.png");
      page.once("dialog", (d) => d.accept());
    }
    await page.getByRole("radio").first().press("Space");
    await expect(page.getByRole("radio").first()).toBeChecked();
    await expect(page.getByTestId("next-item-button")).toBeEnabled();
    await page.getByTestId("next-item-button").press("Enter");
  }
  await expect(position).toHaveText("Question 6 of 6");
  await expect(page.getByRole("cell", { name: "91" }).first()).toBeVisible();
  expect(await page.locator("body").ariaSnapshot()).toContain("Revised figures");
  await page.getByTestId("previous-item-button").press("Enter");
  await expect(position).toHaveText("Question 3 of 6");
});
