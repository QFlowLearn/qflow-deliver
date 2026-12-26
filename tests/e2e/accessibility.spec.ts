import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import JSZip from "jszip";
import { seed } from "./local-d1";
import { xml, createFixedOrderPackage } from "../fixtures/qti/fixed-order-fixture";

test("a dependency change reopens only affected reviews and the scope export omits private evidence", async ({
  page,
  baseURL,
}) => {
  test.skip(baseURL !== "http://127.0.0.1:4173", "Local D1 fixture");
  const task = "Rehearsal " + Date.now();
  const name = "reader" + Date.now();
  try {
    await page.goto("/institution");
    await expect(page.getByRole("button", { name: "Accessibility", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Accessibility", exact: true }).press("Enter");
    const panel = page.locator(".register");
    await expect(panel.getByText("New configuration")).toBeEnabled();
    await panel.getByText("New configuration").press("Enter");
    for (const [key, value] of Object.entries({
      task,
      os: "Windows",
      browser: "Edge",
      technology: "Narrator",
      interaction: "Text",
      accommodation: "Extra time",
      security: "Standard",
      build: "Test",
      owner: "QA",
      dependencies: name + "=1",
      evidence: "private-123",
    }))
      await panel.locator('[name="' + key + '"]').fill(value);
    await panel.getByLabel("Result").selectOption("Tested");
    await panel.getByLabel(/person exercised/).check();
    await panel.getByText("Save review").press("Enter");
    const row = panel.getByRole("row").filter({ hasText: task });
    await expect(row).toContainText("Tested");
    await panel.getByText("Dependency versions").press("Enter");
    await panel.getByLabel(/Changed dependency/).fill(name + "=2");
    await panel.getByText("Flag affected reviews").press("Enter");
    await expect(row).toContainText("Retest required");
    const download = page.waitForEvent("download");
    await panel.getByText("Export scope").press("Enter");
    const json = readFileSync(await (await download).path(), "utf8");
    expect(json).toContain(task);
    expect(json).not.toContain("private-123");
  } finally {
    seed(
      "DELETE FROM accessibility_reviews WHERE json_extract(entry,'$.task')='" +
        task +
        "' OR json_extract(entry,'$.dependency')='" +
        name +
        "=2'",
    );
  }
});
test("typed response and focus survive reconnection on question five before the stage is committed", async ({
  page,
  request,
}) => {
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
  const group = "qflow-group-" + crypto.randomUUID() + "_1_" + crypto.randomUUID() + "_staged_";
  for (const [n, id] of ["E", "F"].entries()) {
    const path = "items/" + id + ".xml";
    let item = await pack.file(path)!.async("string");
    item = item.replace(
      "<qti-item-body>",
      '<qti-item-body><div class="' +
        group +
        (n + 1) +
        '_2"><p>' +
        (n ? "Updated sales 98271" : "Quarterly sales") +
        "</p></div>",
    );
    if (!n)
      item = item
        .replace('base-type="identifier"', 'base-type="string"')
        .replace(
          /<qti-choice-interaction[\s\S]*?<\/qti-choice-interaction>/,
          '<p>Observed change <qti-text-entry-interaction response-identifier="RESPONSE" expected-length="18"/></p>',
        );
    pack.file(path, item);
  }
  const published = await request.post(
    "http://127.0.0.1:8787/internal/publish?assessmentSlug=staged-text",
    {
      headers: {
        "content-type": "application/zip",
        "x-harbor-package-name": "staged.zip",
        "x-harbor-tenant-id": "test_" + Date.now(),
      },
      data: await pack.generateAsync({ type: "nodebuffer" }),
    },
  );
  expect(published.status(), await published.text()).toBe(201);
  await page.goto(
    "/?mode=preview&assessmentVersionId=" + (await published.json()).assessmentVersionId,
  );
  const next = page.getByTestId("next-item-button");
  for (let n = 1; n <= 4; n++) {
    await expect(page.getByTestId("current-item-position")).toHaveText("Question " + n + " of 9");
    await page.getByRole("radio", { name: "B. 4" }).press("Space");
    await expect(next).toBeEnabled();
    await next.press("Enter");
  }
  const input = page.getByRole("textbox").first();
  await input.focus();
  await page.context().setOffline(true);
  await expect(page.getByTestId("connection-update")).toContainText("Offline");
  await page.keyboard.type("Down 3.25%");
  await expect(page.getByTestId("local-questions")).toContainText("5");
  await expect(input).toBeFocused();
  await page.context().setOffline(false);
  await expect(page.getByTestId("connection-update")).toContainText("Server confirmed", {
    timeout: 15000,
  });
  await expect(input).toHaveValue("Down 3.25%");
  await expect(input).toBeFocused();
  await page.reload();
  await expect(input).toHaveValue("Down 3.25%");
  await expect(page.getByText("Updated sales 98271")).toHaveCount(0);
  await expect(next).toBeEnabled();
  page.once("dialog", (dialog) => dialog.accept());
  await next.press("Enter");
  await expect(page.getByTestId("current-item-position")).toHaveText("Question 6 of 9");
  await expect(page.locator(".group-progress [tabindex]").first()).toBeFocused();
});

test("keyboard edits to matching, order, extended text and spatial choices persist together", async ({
  page,
  request,
}) => {
  const zip = new JSZip();
  for (const path of ["imsmanifest.xml", "items/item-1.xml", "items/item-2.xml"]) {
    let xml = readFileSync("tests/fixtures/qti/lab-recovery/" + path, "utf8");
    if (path === "items/item-1.xml")
      xml = xml
        .replace(
          "<qti-item-body>",
          '<qti-response-declaration identifier="PAIR" cardinality="multiple" base-type="directedPair"/><qti-response-declaration identifier="SPOT" cardinality="single" base-type="identifier"/><qti-item-body>',
        )
        .replace(
          "</qti-item-body>",
          `
<qti-match-interaction response-identifier="PAIR" max-associations="2"><qti-prompt>Match the labels</qti-prompt>
<qti-simple-match-set><qti-simple-associable-choice identifier="J" match-max="1">July</qti-simple-associable-choice><qti-simple-associable-choice identifier="M" match-max="1">March</qti-simple-associable-choice></qti-simple-match-set>
<qti-simple-match-set><qti-simple-associable-choice identifier="A1" match-max="1">Three</qti-simple-associable-choice><qti-simple-associable-choice identifier="A2" match-max="1">Seven</qti-simple-associable-choice></qti-simple-match-set></qti-match-interaction>
<qti-hotspot-interaction response-identifier="SPOT" max-choices="1"><qti-prompt>Choose a district</qti-prompt><object data="district.svg" type="image/svg+xml" width="120" height="60">Districts</object><qti-hotspot-choice identifier="LEFT" shape="rect" coords="0,0,60,60" hotspot-label="West"/><qti-hotspot-choice identifier="RIGHT" shape="rect" coords="60,0,120,60" hotspot-label="East"/></qti-hotspot-interaction></qti-item-body>`,
        );
    zip.file(path, xml);
  }
  zip.file(
    "items/district.svg",
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><rect width="60" height="60" fill="blue"/><rect x="60" width="60" height="60" fill="orange"/></svg>',
  );
  const res = await request.post(
    "http://127.0.0.1:8787/internal/publish?assessmentSlug=keyboard-lab",
    {
      headers: {
        "content-type": "application/zip",
        "x-harbor-package-name": "lab.zip",
        "x-harbor-tenant-id": "lab_" + Date.now(),
      },
      data: await zip.generateAsync({ type: "nodebuffer" }),
    },
  );
  expect(res.status(), await res.text()).toBe(201);
  await page.goto("/?mode=preview&assessmentVersionId=" + (await res.json()).assessmentVersionId);
  await expect(page.getByText("Amber").first()).toBeVisible();
  const press = async (name: string) =>
    page.getByRole("button", { name, exact: true }).press("Enter");
  await page.getByRole("radio", { name: /Amber/ }).press("Space");
  await page.getByRole("radio", { name: /Blue/ }).press("Space");
  await page.getByRole("textbox", { name: "Explain your reasoning." }).fill("Quarterly change Δ 3");
  await press("Move Inspect down");
  await press("July");
  await press("Seven");
  await press("West");
  await expect(page.getByRole("button", { name: "West" })).toHaveAttribute("aria-pressed", "true");
  await press("Clear region");
  await expect(page.getByRole("button", { name: "West" })).toHaveAttribute("aria-pressed", "false");
  await press("Remove pair 1");
  await expect(
    page.getByRole("list", { name: "Match selected pairs" }).getByRole("listitem"),
  ).toHaveCount(0);
  await press("March");
  await press("Three");
  await press("East");
  await expect(page.getByTestId("response-save-status")).toContainText("Server confirmed");
  await page.reload();
  await expect(page.getByRole("radio", { name: /Blue/ })).toBeChecked();
  await expect(page.getByRole("textbox", { name: "Explain your reasoning." })).toHaveValue(
    "Quarterly change Δ 3",
  );
  await expect(
    page.getByRole("list", { name: "Order current order" }).getByRole("listitem").first(),
  ).toContainText("Decide");
  await expect(page.getByRole("list", { name: "Match selected pairs" })).toContainText(
    /March.*Three/,
  );
  await expect(page.getByRole("button", { name: "East" })).toHaveAttribute("aria-pressed", "true");
  await press("Reset order");
  await expect(
    page.getByRole("list", { name: "Order current order" }).getByRole("listitem").first(),
  ).toContainText("Inspect");
  await press("Clear choice");
  await expect(page.getByRole("radio", { name: /Blue/ })).not.toBeChecked();
  await expect(page.getByTestId("response-save-status")).toContainText("Server confirmed");
  await page.reload();
  await expect(page.getByRole("radio", { name: /Blue/ })).not.toBeChecked();
  await expect(page.getByRole("textbox", { name: "Explain your reasoning." })).toHaveValue(
    "Quarterly change Δ 3",
  );
  await expect(page.getByRole("button", { name: "East" })).toHaveAttribute("aria-pressed", "true");
});
