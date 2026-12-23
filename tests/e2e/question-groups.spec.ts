import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import JSZip from "jszip";
import { xml, createFixedOrderPackage } from "../fixtures/qti/fixed-order-fixture";

const origin = "http://127.0.0.1:8787";
for (const mode of ["shared", "staged"]) {
  const width = 390;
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
            (n ? "<p>Later result</p>" : "") +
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
    await page.goto(`/?mode=preview&assessmentVersionId=${version.assessmentVersionId}`);
    await expect(page.getByTestId("current-item-position")).toHaveText("Question 1 of 9");
    const attemptId = await page.getByTestId("attempt-id").textContent();
    if (!attemptId) throw new Error("Attempt identity is missing");

    const answer = page.getByRole("radio", { name: "B. 4" });
    await answer.check();
    await expect(page.getByText("Later result")).toHaveCount(0);
    await page.getByRole("button", { name: /Enlarge.*Shared figure/ }).press("Enter");
    await page.getByRole("button", { name: "Zoom in" }).press("Enter");
    await expect(page.getByText("200%", { exact: true })).toBeVisible();
    const next = page.getByTestId("next-item-button");
    if (mode === "staged") {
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
