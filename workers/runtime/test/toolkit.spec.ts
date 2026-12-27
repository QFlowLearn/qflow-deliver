import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { applyD1Migrations, env as testEnv, createExecutionContext } from "cloudflare:test";
import { defaultTools, examTools, type ExamTools } from "@harbor/attempt-protocol";
import { runtimeEnv as env, origin, request } from "./assigned-fixture";
import worker from "../src/index";
import { readToolkit } from "../src/delivery/toolkit";
import { projectCandidateDeliveryPolicy } from "../src/delivery/candidate-delivery-policy";
import { createAttemptEntry } from "../src/launch/create-preview-attempt";
import { readDeliveryItem, readDeliveryManifest } from "../src/routes/student/content";
import manifest from "../../../tests/fixtures/qti/basic-assessment-multi/imsmanifest.xml?raw";
import first from "../../../tests/fixtures/qti/basic-assessment-multi/items/item-1.xml?raw";
import second from "../../../tests/fixtures/qti/basic-assessment-multi/items/item-2.xml?raw";
import image from "../../../tests/fixtures/qti/basic-assessment-multi/assets/stimulus.svg?raw";

const sheet = { title: "Integral table", version: "Revision 7", text: "Private formula 873" };
const settings = { calculator: "basic", reference: sheet, scratch: true } as const;
const toolkit = { exam: { ...defaultTools, flags: false }, sections: [{ id: "open", settings }] };
describe("Exam toolkit", () => {
  it.each([
    { calculator: "scientific" },
    { reference: { ...sheet, version: "" } },
    { reference: { ...sheet, text: "   " } },
    { reference: { ...sheet, text: "https://example.org" } },
    { reference: { ...sheet, text: "<img src=x>" } },
    { flags: "false" },
    { timer: "never" },
  ])("rejects an unavailable or incomplete configuration %j", (exam) => {
    expect(() => readToolkit({ exam, sections: [] })).toThrow();
    expect(() => readToolkit({ exam: {}, sections: [{ id: "A", settings: exam }] })).toThrow();
  });
  it("distinguishes inherited reference and an explicit closed section", () => {
    const policy = readToolkit({
      exam: settings,
      sections: [{ id: "closed", settings: { reference: null, calculator: "none" } }],
    });
    expect(examTools(policy, "closed")).toMatchObject({
      reference: null,
      calculator: "none",
      scratch: true,
    });
    expect(examTools(policy, "other")).toMatchObject(settings);
    expect(() =>
      readToolkit({ ...toolkit, sections: [...toolkit.sections, ...toolkit.sections] }),
    ).toThrow(/unique/);
  });
  it("publishes a two-section test and only delivers the approved sheet with a permitted item", async () => {
    await applyD1Migrations(env.HARBOR_DB, testEnv.TEST_MIGRATIONS);
    const zip = new JSZip();
    zip.file(
      "imsmanifest.xml",
      manifest
        .replace(/<organizations>[^]*?<\/organizations>/, "<organizations/>")
        .replace(
          "<resources>",
          '<resources><resource identifier="test" type="imsqti_test_xmlv3p0" href="assessment.xml"><file href="assessment.xml"/><dependency identifierref="item-1-resource"/><dependency identifierref="item-2-resource"/></resource>',
        ),
    );
    zip.file("items/item-1.xml", first);
    zip.file("items/item-2.xml", second);
    zip.file("assets/stimulus.svg", image);
    zip.file(
      "assessment.xml",
      `<qti-assessment-test xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0" identifier="exam" title="Toolkit"><qti-test-part identifier="part" navigation-mode="linear" submission-mode="individual">
 <qti-assessment-section identifier="closed" title="First" visible="true"><qti-assessment-item-ref identifier="q1" href="items/item-1.xml"/></qti-assessment-section>
 <qti-assessment-section identifier="open" title="Second" visible="true"><qti-assessment-item-ref identifier="q2" href="items/item-2.xml"/></qti-assessment-section>
 </qti-test-part></qti-assessment-test>`,
    );
    const res = await worker.fetch(
      new Request(origin + "/internal/publish?assessmentSlug=tool-" + crypto.randomUUID(), {
        method: "POST",
        headers: {
          "x-harbor-admin-key": env.HARBOR_ADMIN_KEY ?? "",
          "x-harbor-tenant-id": "tenant_auth",
          "x-harbor-package-name": "tools.zip",
          "content-type": "application/zip",
        },
        body: await zip.generateAsync({ type: "arraybuffer" }),
      }),
      env,
      createExecutionContext(),
    );
    expect(res.status, await res.clone().text()).toBe(201);
    const { assessmentId, assessmentVersionId } = await res.json<{
      assessmentId: string;
      assessmentVersionId: string;
    }>();
    const assignmentId = "exam_" + crypto.randomUUID();
    const create = (id: string) =>
      request("/internal/assignments", {
        method: "POST",
        admin: true,
        body: {
          assignmentId,
          assessmentVersionId,
          assessmentId,
          title: "Policy",
          status: "active",
          actor: { role: "system", actorId: "test" },
          policySnapshot: {
            reportingTimezone: "UTC",
            maxAttempts: 1,
            timeLimitSeconds: 3600,
            navigationMode: "linear",
            standaloneAllowed: true,
            iframeAllowed: false,
            allowedEmbedOrigins: [],
            secureBrowserRequired: false,
            toolkit: { ...toolkit, sections: [{ id, settings }] },
          },
        },
      });
    expect((await create("removed")).status).toBe(400);
    const saved = await create("open");
    expect(saved.status, await saved.clone().text()).toBe(201);
    const a = await createAttemptEntry({
      assignmentId,
      assessmentVersionId,
      db: env.HARBOR_DB,
      bucket: env.CONTENT_BUCKET,
      launch: {
        mode: "preview",
        actor: { kind: "preview-operator", id: "test", displayName: "Test" },
      },
    });
    const url = new URL(origin + "/api/content?attemptId=" + a.attemptId);
    const context = { url, env, request: new Request(url) };
    const summary = await readDeliveryManifest(context);
    for (const text of [
      JSON.stringify(projectCandidateDeliveryPolicy(a.deliveryPolicy)),
      await summary.text(),
    ]) {
      for (const secret of Object.values(sheet)) expect(text).not.toContain(secret);
    }
    const read = async (itemId: string) =>
      (await readDeliveryItem({ ...context, itemId })).json<{ item: { tools: ExamTools } }>();
    expect((await read("item-1")).item.tools).toEqual(toolkit.exam);
    await expect(read("item-2")).rejects.toMatchObject({ status: 403 });
    const nav = await request("/api/attempts/" + a.attemptId + "/events", {
      method: "POST",
      body: {
        attemptId: a.attemptId,
        sequenceNumber: 1,
        clientSessionId: "exam-tools",
        clientTimestamp: new Date().toISOString(),
        eventId: "move",
        idempotencyKey: "move",
        itemRef: a.currentItemRef,
        type: "navigation.requested",
        payload: { targetItemRef: { itemId: "item-2", itemHref: "items/item-2.xml" } },
      },
    });
    expect(nav.ok, await nav.clone().text()).toBe(true);
    await expect(read("item-1")).rejects.toMatchObject({ status: 403 });
    expect((await read("item-2")).item.tools).toEqual({ ...toolkit.exam, ...settings });
  });
});
