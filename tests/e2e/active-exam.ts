import { durationEntry } from "../../apps/harbor-web/src/lib/duration-entry";
import { readFileSync } from "node:fs";
import path from "node:path";

import JSZip from "jszip";
import { type APIRequestContext, type Page, expect, test } from "@playwright/test";

const workerOrigin = "http://127.0.0.1:8787";
const fixtureRoot = path.resolve(process.cwd(), "tests/fixtures/qti/presidents-sampler-demo");

async function createFixturePackage(count: number, diagram = false): Promise<Buffer> {
  const zip = new JSZip();
  if (diagram)
    zip.file(
      "items/map.png",
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      { base64: true },
    );
  const extra = Array.from({ length: count - 12 }, (_, i) => i + 13);
  zip.file(
    "imsmanifest.xml",
    readFileSync(path.join(fixtureRoot, "imsmanifest.xml"), "utf8")
      .replace(
        '<file href="items/item-1.xml"/>',
        `<metadata><standard-alignment standard-id="DATA-04" framework="School" version="2026">Interpret data</standard-alignment></metadata><file href="items/item-1.xml"/>`,
      )
      .replace(
        "</organization>",
        extra
          .map((n) => `<item identifier="item-${n}" identifierref="item-${n}-resource"/>`)
          .join("") + "</organization>",
      )
      .replace(
        "</resources>",
        extra
          .map(
            (n) =>
              `<resource identifier="item-${n}-resource" type="imsqti_item_xmlv3p0" href="items/item-${n}.xml"><file href="items/item-${n}.xml"/>${diagram ? '<file href="items/map.png"/>' : ""}</resource>`,
          )
          .join("") + "</resources>",
      ),
  );
  for (let i = 1; i <= count; i++) {
    const name = "items/item-" + i + ".xml";
    if (diagram && i === 3) {
      const item = readFileSync(path.join(fixtureRoot, name), "utf8");
      zip.file(
        name,
        item
          .replace('base-type="identifier"', 'base-type="string"')
          .replace("<qti-value>B</qti-value>", "<qti-value>Abraham Lincoln</qti-value>")
          .replace(
            /<qti-choice-interaction[^]*?<\/qti-choice-interaction>/,
            '<qti-extended-text-interaction response-identifier="RESPONSE" expected-lines="5"/>',
          ),
      );
      continue;
    }
    zip.file(
      name,
      readFileSync(path.join(fixtureRoot, i > 12 ? "items/item-1.xml" : name), "utf8")
        .replace(
          "<qti-item-body>",
          diagram && i > 12
            ? '<qti-item-body><p><img src="map.png" alt="District map"/><math xmlns="http://www.w3.org/1998/Math/MathML"><mn>1</mn></math></p>'
            : "<qti-item-body>",
        )
        .replace('identifier="item-1"', `identifier="item-${i}"`)
        .replace('max-choices="1"', 'shuffle="true" max-choices="1"'),
    );
  }
  return zip.generateAsync({ type: "nodebuffer" });
}

export async function publishFixture(
  request: APIRequestContext,
  seed: string,
  count: number,
  diagram = false,
): Promise<{
  assessmentId: string;
  assessmentVersionId: string;
}> {
  const response = await request.post(`${workerOrigin}/internal/publish?assessmentSlug=${seed}`, {
    headers: {
      "content-type": "application/zip",
      "x-harbor-package-name": "score-corrections.zip",
      "x-harbor-tenant-id": "tenant_local_demo",
    },
    data: await createFixturePackage(count, diagram),
  });

  expect(response.status()).toBe(201);
  return response.json();
}

export async function activeExam(
  page: Page,
  request: APIRequestContext,
  parallelIndex: number,
  count = 12,
  timeLimitSeconds?: number,
  diagram = false,
  configure?: (page: Page) => Promise<void>,
) {
  const published = await publishFixture(
    request,
    `corrections-${parallelIndex}-${Date.now()}`,
    count,
    diagram,
  );

  test.setTimeout(90000);
  await page.goto("/");
  await page.getByTestId("password-login-button").click();
  await page.getByTestId("institutional-login-button").click();
  await expect(page.getByTestId("signed-in-learner")).toHaveText("Morgan Lee");

  const learnerId = await page.evaluate(async () => {
    const response = await fetch("/api/auth/session");
    const body = await response.json();
    return body.learner.id as string;
  });

  const assignmentTitle = `Scoring review ${parallelIndex}-${Date.now()}`;

  const existing = await page.request.get("/api/instructor/assignments");
  expect(existing.ok()).toBe(true);
  const hasSelection = (await existing.json()).assignments.length > 0;
  await page.getByTestId("nav-link-assessments").click();
  await expect(page).toHaveURL(/\/assessments(?:\?[^#]*)?$/);
  // Refresh can be enabled before the initial roster has started loading.
  if (hasSelection) await expect(page.getByTestId("selected-assessment-status")).toBeVisible();
  await expect(
    page.locator(".intro-actions").getByRole("button", { name: "Refresh", exact: true }),
  ).toBeEnabled();
  await page.getByTestId("assessment-new-button").click();
  await page.getByTestId("assessment-package-select").selectOption(published.assessmentVersionId);
  await page.getByTestId("assessment-title-input").fill(assignmentTitle);
  if (timeLimitSeconds) {
    await page.getByText("Scheduling and attempt rules", { exact: true }).click();
    await page.getByLabel("Time limit (minutes)").fill(durationEntry(timeLimitSeconds));
    await page.getByLabel("Grace period (minutes)").fill("0");
  }
  await configure?.(page);
  await page.getByText("Targets", { exact: true }).click();
  await page.getByText("Paste learner IDs", { exact: true }).click();
  await page.getByTestId("assessment-learner-targets-input").fill(learnerId);
  const create = page.getByTestId("assessment-save-button");
  await expect(create).toHaveText("Create assignment");
  await expect(page.getByTestId("assessment-status-select")).toHaveValue("draft");
  await create.click();

  const assignmentCard = page
    .locator('[data-testid^="assessment-card-"]')
    .filter({ hasText: assignmentTitle });
  await expect(assignmentCard).toBeVisible();
  await expect(assignmentCard).toContainText(assignmentTitle);
  const assignmentCardTestId = await assignmentCard.getAttribute("data-testid");
  const assignmentId = assignmentCardTestId?.replace("assessment-card-", "") ?? "";
  expect(assignmentId).not.toBe("");
  await page.getByTestId("assessment-activate-button").click();
  await expect(page.getByTestId("selected-assessment-status")).toHaveText("active");
  await expect(page.getByTestId("assessment-activate-button")).toHaveCount(0);
  await expect(page.getByTestId("assessment-close-button")).toBeVisible();

  const student = await page.context().newPage();
  await student.goto("/");
  const learnerAction = student.getByTestId(`student-assessment-action-${assignmentId}`);
  await expect(learnerAction).toHaveText("Start Assessment");
  return { student, assignmentId, assignmentTitle, learnerAction, learnerId };
}
