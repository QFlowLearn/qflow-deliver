import { ids, xml, createFixedOrderPackage } from "../../../tests/fixtures/qti/fixed-order-fixture";
import { applyD1Migrations, env } from "cloudflare:test";
import { exports as workerExports } from "cloudflare:workers";
import { expect, it } from "vitest";
import { type DeliveryManifest } from "@harbor/content-model";
import type { BootstrapEnvelope, BootstrapPayload } from "@harbor/attempt-protocol";
import { FixedTestOrderRuntime } from "../src/attempts/fixed-test-order-runtime";
import itemXml from "../../../tests/fixtures/qti/basic-assessment/items/item-1.xml?raw";
import stimulusSvg from "../../../tests/fixtures/qti/basic-assessment/assets/stimulus.svg?raw";

const descriptor = {
  objectKey: "fixed-ordering/test.xml",
  testHref: "test.xml",
  itemIdsByRef: Object.fromEntries(ids.map((id) => [`ref_${id}`, id])),
};
const itemRefs = ids.map((id) => ({ itemId: id, itemHref: `items/${id}.xml` }));

async function post(path: string, body: unknown) {
  return workerExports.default.fetch(
    new Request(`https://harbor.local${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}
async function content(attemptId: string) {
  const response = await workerExports.default.fetch(
    new Request(`https://harbor.local/api/content/manifest?attemptId=${attemptId}`),
  );
  expect(response.status, await response.clone().text()).toBe(200);
  return response.json<{
    itemOrder: string[];
    currentItemId: string;
    items: Record<string, { itemHref: string }>;
  }>();
}
async function bootstrap(accessCode: string, actorId: string, clientSessionId: string) {
  const launch = await post("/api/launch/access-code", {
    accessCode,
    actor: { kind: "access-code-candidate", id: actorId, displayName: "Reader" },
  });
  expect(launch.status, await launch.clone().text()).toBe(201);
  const envelope = await launch.json<BootstrapEnvelope>();
  const response = await post("/api/bootstrap", {
    bootstrapToken: envelope.bootstrapToken,
    clientSessionId,
  });
  expect(response.status, await response.clone().text()).toBe(200);
  return response.json<BootstrapPayload>();
}

import JSZip from "jszip";
it("restores grouped permutations without splitting the group or moving fixed anchors", async () => {
  await env.CONTENT_BUCKET.put(descriptor.objectKey, xml);
  const groups = [
    {
      id: crypto.randomUUID(),
      instance: crypto.randomUUID(),
      mode: "shared" as const,
      revision: 1,
      members: ["G", "H"],
    },
  ];
  const runtime = new FixedTestOrderRuntime(env.CONTENT_BUCKET);
  const positions = new Set<number>();
  for (let seed = 0; seed < 16; seed++) {
    const generated = await runtime.prepare(descriptor, itemRefs, { kind: "new", seed }, groups);
    const refs = generated.order.sections.flatMap((s) => s.itemRefs);
    expect(refs[1]).toBe("ref_B");
    const pos = refs.indexOf("ref_G");
    expect(refs[pos + 1]).toBe("ref_H");
    positions.add(pos);
    expect((await runtime.restore({ descriptor, order: generated.order }, itemRefs)).order).toEqual(
      generated.order,
    );
  }
  expect(positions.size).toBe(2);
});
it("enforces disclosure on the item, asset and write paths, survives relaunch and rejects incomplete groups", async () => {
  await applyD1Migrations(env.HARBOR_DB, env.TEST_MIGRATIONS);
  const pack = await JSZip.loadAsync(
    await createFixedOrderPackage(
      itemXml,
      stimulusSvg,
      xml.replaceAll('shuffle="true"', 'shuffle="false"').replace(' fixed="true"', ""),
    ),
  );
  const exhibitId = crypto.randomUUID();
  const prefix = "qflow-group-" + crypto.randomUUID() + "_1_" + crypto.randomUUID() + "_staged_";
  const publish = async () =>
    workerExports.default.fetch(
      new Request("https://harbor.local/internal/publish?assessmentSlug=groups", {
        method: "POST",
        headers: {
          "content-type": "application/zip",
          "x-harbor-package-name": "groups.zip",
          "x-harbor-tenant-id": "tenant_groups",
        },
        body: await pack.generateAsync({ type: "arraybuffer" }),
      }),
    );
  pack.file("assets/later.svg", stimulusSvg.replace("</svg>", "<title>Result</title></svg>"));
  for (const [n, id] of ["A", "B"].entries()) {
    const path = "items/" + id + ".xml";
    pack.file(
      path,
      (await pack.file(path)!.async("string")).replace(
        "<qti-item-body>",
        '<qti-item-body><div class="' +
          prefix +
          (n + 1) +
          '_2">' +
          (n
            ? '<p class="qflow-exhibit-' +
              exhibitId +
              '_2">Report</p><img src="../assets/later.svg" alt="Result" />'
            : "<p>Passage</p>") +
          "</div>",
      ),
    );
    if (!n) expect((await publish()).status).toBe(422);
  }
  const published = await publish();
  expect(published.status, await published.clone().text()).toBe(201);
  const version = await published.json<{
    assessmentVersionId: string;
    manifestObjectKey: string;
  }>();
  const manifest = await (await env.CONTENT_BUCKET.get(
    version.manifestObjectKey,
  ))!.json<DeliveryManifest>();
  expect(manifest.questionGroups?.[0].members).toEqual(["A", "B"]);
  expect(manifest.questionGroups?.[0].exhibits).toEqual({ B: [{ id: exhibitId, revision: 2 }] });
  const issued = await post("/internal/access-codes", {
    assessmentVersionId: version.assessmentVersionId,
    code: "GROUPS-TEST",
  });
  const { accessCode } = await issued.json<{ accessCode: string }>();
  const first = await bootstrap(accessCode, "reader_one", "client");
  let { attemptId } = first;
  const initial = await content(attemptId);
  expect(initial.items.B).toMatchObject({ stage: { hidden: true }, title: "", assetIds: [] });
  const read = async (path: string) =>
    workerExports.default.fetch(
      new Request("https://harbor.local/api/content/" + path + "?attemptId=" + attemptId),
    );
  const future =
    "assets/" + manifest.items.B.assetIds.find((a) => !manifest.items.A.assetIds.includes(a));
  expect((await read("items/B")).status).toBe(403);
  expect((await read(future)).status).toBe(403);
  const send = async (sequenceNumber: number, type: string, payload: unknown) => {
    const eventId = crypto.randomUUID();
    return post("/api/attempts/" + attemptId + "/events", {
      attemptId,
      eventId,
      idempotencyKey: eventId,
      sequenceNumber,
      clientTimestamp: new Date().toISOString(),
      clientSessionId: "client",
      itemRef: first.session.currentItemRef,
      type,
      payload,
    });
  };
  const nav = { targetItemRef: itemRefs[1] };
  const commit = { ...nav, commitStage: true };
  const change = {
    responseKey: "A",
    responseState: {
      itemState: {
        responseVariables: [{ identifier: "RESPONSE", value: "B" }],
        outcomeVariables: [],
      },
    },
  };
  expect((await send(1, "navigation.requested", nav)).status).toBe(409);
  expect((await send(1, "navigation.requested", commit)).status).toBe(409);
  expect((await send(1, "response.changed", { ...change, responseKey: "B" })).status).toBe(409);
  expect((await send(1, "response.changed", { ...change, responseState: null })).status).toBe(409);
  expect((await read("items/B")).status).toBe(403);
  const saved = await send(1, "response.changed", change);
  expect(saved.status, await saved.clone().text()).toBe(200);
  expect((await read("items/B")).status).toBe(403);
  const reveal = await send(2, "navigation.requested", commit);
  expect(reveal.status, await reveal.clone().text()).toBe(200);
  expect((await read(future)).status).toBe(200);
  expect((await read("items/B")).status).toBe(200);
  const resumed = await bootstrap(accessCode, "reader_one", "client");
  expect(resumed.session.currentItemRef.itemId).toBe("B");
  expect((await content(attemptId)).items.A).toMatchObject({ stage: { locked: true } });
  expect((await send(3, "response.changed", change)).status).toBe(409);
  const transfer = await post("/internal/attempts/" + attemptId + "/actions", {
    actionId: crypto.randomUUID(),
    type: "transfer-workstation",
    clientSessionId: "loaner",
    actor: { role: "operator", actorId: "staff" },
    reason: "Verified device failure",
    effectiveAt: new Date().toISOString(),
  });
  expect(transfer.status, await transfer.clone().text()).toBe(200);
  const replacement = await bootstrap(accessCode, "reader_one", "loaner");
  expect(replacement.assessmentVersionId).toEqual(first.assessmentVersionId);
  expect(replacement.session.currentItemRef.itemId).toBe("B");
  expect(replacement.session.transferredAt).toBeTruthy();
  expect(replacement.session.lastSaveReceiptId).toBeTruthy();
  expect(replacement.session.timing?.softCloseAt).toEqual(first.session.timing?.softCloseAt);
  const restored = await content(attemptId);
  expect(restored.itemOrder).toEqual(initial.itemOrder);
  expect(restored.items.A).toMatchObject({ stage: { locked: true } });
  attemptId = (await bootstrap(accessCode, "deadline", "client")).attemptId;
  const requestedAt = new Date().toISOString();
  expect((await send(1, "submit.requested", { requestedAt })).status).toBe(409);
  const expiry = await send(1, "timing.auto-submit.requested", {
    requestedAt,
    reason: "max-time-reached",
    scopeKey: null,
  });
  expect(expiry.status, await expiry.clone().text()).toBe(200);
  expect(await expiry.json()).toMatchObject({ attemptStatus: "submitted" });
  expect((await read("items/B")).status).toBe(403);
  const blank = {
    responseKey: "A",
    responseState: {
      itemState: {
        responseVariables: [{ identifier: "RESPONSE", value: null }],
        outcomeVariables: [],
      },
    },
  };
  for (const required of [true, false]) {
    attemptId = (await bootstrap(accessCode, "blank_" + required, "client")).attemptId;
    const now = new Date().toISOString();
    const policy = await post("/internal/attempts/" + attemptId + "/policy", {
      commandId: crypto.randomUUID(),
      type: "set-accommodations",
      actor: { role: "operator", actorId: "exam_staff" },
      reason: "Question policy",
      issuedAt: now,
      effectiveAt: now,
      accommodations: { rendererPnp: {}, sessionControl: { allow_skipping: !required } },
    });
    expect(policy.status, await policy.clone().text()).toBe(200);
    expect((await send(1, "response.changed", blank)).status).toBe(200);
    const result = await send(2, "navigation.requested", commit);
    expect(result.status, await result.clone().text()).toBe(required ? 409 : 200);
    expect((await read("items/B")).status).toBe(required ? 403 : 200);
  }
});
