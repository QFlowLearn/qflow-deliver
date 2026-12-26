import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import JSZip from "jszip";
import type { ScheduleWorkspace } from "@harbor/attempt-protocol";

test("schedule 240 students, correct an import and preserve personal time across a room move", async ({
  page,
  request,
  browser,
}) => {
  test.setTimeout(120000);
  const worker = "http://127.0.0.1:8787";
  const seed = "sitting-" + Date.now();
  const actor = { role: "instructor", actorId: "scheduling" };
  const zip = new JSZip();
  for (const file of [
    "imsmanifest.xml",
    ...Array.from({ length: 12 }, (_, i) => "items/item-" + (i + 1) + ".xml"),
  ])
    zip.file(file, readFileSync("tests/fixtures/qti/presidents-sampler-demo/" + file));
  const published = await request.post(worker + "/internal/publish?assessmentSlug=" + seed, {
    headers: {
      "content-type": "application/zip",
      "x-harbor-package-name": "exam.zip",
      "x-harbor-tenant-id": "tenant_local_demo",
    },
    data: await zip.generateAsync({ type: "nodebuffer" }),
  });
  expect(published.status()).toBe(201);
  const alt = await browser.newPage();
  const learners = [];
  for (const [p, profile] of [
    [page, "demo-student"],
    [alt, "demo-student-alt"],
  ] as const) {
    await p.request.get(worker + "/api/auth/institutional/login?profile=" + profile);
    const session = await (await p.request.get(worker + "/api/auth/session")).json();
    learners.push(session.learner.id);
  }
  const csvText = [
    "student_id,display_name,email,section_id,section_name,status",
    ...Array.from({ length: 238 }, (_, i) =>
      [seed + i, "Student " + i, seed + i + "@example.edu", seed, seed, "active"].join(","),
    ),
  ].join("\n");
  const imported = await request.post(worker + "/api/instructor/provisioning/csv/apply", {
    data: { sourceName: seed, csvText, actor },
  });
  expect(imported.status(), (await imported.text()).slice(0, 300)).toBe(201);
  const sections = await (await request.get(worker + "/api/instructor/sections")).json();
  const section = sections.sections.find((s: { sourceId: string }) => s.sourceId === seed);
  await page.goto("/");
  await page.getByTestId("nav-link-assessments").click();
  const existing = await (await request.get(worker + "/api/instructor/assignments")).json();
  if (existing.assignments.length)
    await expect(page.getByTestId("selected-assessment-status")).toBeVisible();
  await page.getByTestId("assessment-new-button").click();
  await page
    .getByTestId("assessment-package-select")
    .selectOption((await published.json()).assessmentVersionId);
  await page.getByTestId("assessment-title-input").fill(seed);
  await page.getByText("Scheduling and attempt rules", { exact: true }).click();
  await page.getByLabel("Time limit (minutes)").fill("120");
  await page.getByText("Targets", { exact: true }).click();
  await page.getByText("Paste learner IDs", { exact: true }).click();
  await page.getByTestId("assessment-learner-targets-input").fill(learners.join("\n"));
  await page.getByTestId("assessment-section-targets-input").fill(section.id);
  await page.getByTestId("assessment-save-button").click();
  const card = page.locator('[data-testid^="assessment-card-"]').filter({ hasText: seed });
  await expect(card).toBeVisible();
  const id = (await card.getAttribute("data-testid"))!.replace("assessment-card-", "");
  const url = worker + "/api/instructor/assignments/" + id;
  try {
    const data: ScheduleWorkspace = await (await request.get(url + "/schedule")).json();
    expect(data.people).toHaveLength(240);
    const others = data.people.map((p) => p.id).filter((id) => !learners.includes(id));
    const center = [learners[0], ...others.slice(213, 227)];
    for (const student of center) {
      const response = await request.put(url + "/learners/" + student + "/override", {
        data: { actor, policyOverrides: { additionalTimeSeconds: 3600 } },
      });
      expect(response.status()).toBe(200);
    }
    const open = () => page.getByRole("button", { name: "Schedule sittings" }).click();
    await open();
    const d = page.getByRole("dialog", { name: "Exam sittings" });
    const click = (name: string) => d.getByRole("button", { name, exact: true }).click();
    await d.getByLabel("Time zone").fill("UTC");
    const wall = (minutes: number) =>
      new Date(Date.now() + minutes * 60000).toISOString().slice(0, 16);
    const start = wall(-5),
      last = wall(30),
      close = wall(135);
    for (const [name, list] of [
      ["Main hall", others.slice(0, 180)],
      ["Room B", [learners[1], ...others.slice(180, 213), others[180]]],
      ["Testing center", center],
      ["Remote", others.slice(228)],
    ] as const) {
      await click("+ Add sitting");
      await d.getByLabel("Sitting name").fill(name);
      await d.getByLabel("Capacity").fill("180");
      if (name === "Remote") await d.getByLabel("Mode").selectOption("remote");
      await d.getByLabel(/Location and instructions|Remote instructions/).fill("Join " + name);
      await d.getByLabel("Entry opens").fill(start);
      await d.getByLabel("Last entry").fill(last);
      if (name === "Room B") await d.getByLabel(/Fixed close/).fill(close);
      await d.getByText("Import placements", { exact: true }).click();
      await d.getByLabel(/Student IDs/).fill(list.join("\n"));
      await click("Replace sitting list");
      await d.getByText("Import placements", { exact: true }).click();
    }
    const proctor = d.getByRole("checkbox", { name: "Require Constructor Proctor" });
    await proctor.check();
    await click("Check schedule");
    await expect(
      d.getByText(/Configure Constructor Proctor|Constructor Proctor requires/).first(),
    ).toBeVisible();
    await expect(d.getByText("239 of 240 placed")).toBeVisible();
    await expect(d.getByText(/Duplicate placement/)).toBeVisible();
    await expect(d.getByText(/Assign this student/)).toBeVisible();
    await expect(d.getByRole("button", { name: "Publish schedule" })).toBeDisabled();
    await proctor.uncheck();
    await click("Room B · 35/180");
    await d.getByText("Import placements", { exact: true }).click();
    await d
      .getByLabel(/Student IDs/)
      .fill([learners[1], ...others.slice(180, 213), others[227]].join("\n"));
    await click("Replace sitting list");
    await d.getByLabel("Sitting for Morgan Lee").selectOption("1");
    await click("Check schedule");
    await expect(d.getByText(/Full time does not fit/)).toBeVisible();
    await d.getByLabel(/Fixed close/).fill(wall(220));
    await click("Save draft");
    await expect(d.getByText("Draft saved")).toBeVisible();
    await page.reload();
    await card.click();
    await open();
    await click("Check schedule");
    await click("Publish schedule");
    await expect(d.getByText("Schedule published")).toBeVisible();
    await click("Room B · 36/180");
    await d.getByLabel("Location and instructions").fill("Meet at east entrance");
    await click("Check schedule");
    await click("Publish changes");
    await expect(d.getByText(/36 need updated instructions/)).toBeVisible();
    for (const [student, minutes] of [
      [page, 180],
      [alt, 120],
    ] as const) {
      await student.goto("/");
      const action = student.getByTestId("student-assessment-action-" + id);
      await expect(action).toBeEnabled();
      const item = student.locator("article").filter({ has: action });
      await expect(item).toContainText("Meet at east entrance");
      await expect(item).toContainText(minutes + " min");
      await expect(item).not.toContainText("Join Remote");
      const bootstrap = student.waitForResponse((r) => r.url().endsWith("/api/bootstrap"));
      await action.click();
      expect((await (await bootstrap).json()).policy.timing.effectiveTimeLimitSeconds).toBe(
        minutes * 60,
      );
      await expect(student.getByTestId("delivery-state")).toHaveText("active");
    }
  } finally {
    await request.post(url + "/close");
    await alt.close();
  }
});

test("a copied provider return link offers recovery without exposing an exam", async ({ page }) => {
  await page.goto("/?checkin=" + crypto.randomUUID());
  await expect(
    page.getByRole("alert").filter({ hasText: "Return to your exam in the original browser" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Verify admission and enter" })).toHaveCount(0);
});
