import { type Watch, type Preview, type Intervention } from "@harbor/attempt-protocol";
import { type BootstrapPayload } from "@harbor/attempt-protocol";
import { waitOnExecutionContext } from "cloudflare:test";
import type { ExamSchedule, ScheduleWorkspace } from "@harbor/attempt-protocol";
import JSZip from "jszip";
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:test";
import { expect } from "vitest";
import runtimeWorker, { type Env } from "../src/index";
import {
  ensureLearnerIdentity,
  createHarborSession,
  buildSessionCookieHeader,
} from "../src/routes/auth/session";
import manifestXml from "../../../tests/fixtures/qti/basic-assessment/imsmanifest.xml?raw";
import itemXml from "../../../tests/fixtures/qti/basic-assessment/items/item-1.xml?raw";
import stimulusSvg from "../../../tests/fixtures/qti/basic-assessment/assets/stimulus.svg?raw";

export const runtimeEnv: Env = {
  ...env,
  ALLOW_UNSAFE_LOCAL_INSTRUCTOR_AUTH: undefined,
  ALLOW_UNSAFE_LOCAL_INTERNAL_API: undefined,
  ALLOW_UNSAFE_LOCAL_INSTITUTIONAL_AUTH: undefined,
};
export const origin = "https://lab.example";
export async function request(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    cookie?: string;
    admin?: boolean;
    headers?: HeadersInit;
    adminKey?: string;
    runtime?: Env;
  } = {},
): Promise<Response> {
  const headers = new Headers(options.headers);
  if (options.cookie) headers.set("cookie", options.cookie);
  if (options.admin) headers.set("x-harbor-admin-key", env.HARBOR_ADMIN_KEY ?? "");
  if (options.adminKey !== undefined) headers.set("x-harbor-admin-key", options.adminKey);
  if (options.body !== undefined) headers.set("content-type", "application/json");
  const ctx = createExecutionContext();
  const response = await runtimeWorker.fetch(
    new Request(`${origin}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    }),
    options.runtime ?? runtimeEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}
export async function identity(
  tenantId = "tenant_auth",
  suffix = crypto.randomUUID(),
  issuer = "https://identity.example",
) {
  const learner = await ensureLearnerIdentity({
    db: env.HARBOR_DB,
    tenantId,
    providerKind: "institutional-sso",
    issuer,
    subject: suffix,
    displayName: `Staff ${suffix}`,
  });
  const session = await createHarborSession({
    db: env.HARBOR_DB,
    learner,
    providerKind: "institutional-sso",
    issuer,
    subject: suffix,
  });
  const cookie = await buildSessionCookieHeader(
    session.id,
    env.BOOTSTRAP_SIGNING_SECRET,
    session.expiresAt,
  );
  return { learner, session, cookie };
}
export async function grant(
  learnerId: string,
  role: string,
  assignmentId: string | null = null,
  tenantId = "tenant_auth",
) {
  const id = `grant_${crypto.randomUUID()}`;
  const response = await request(`/internal/staff/grants/${id}`, {
    method: "PUT",
    admin: true,
    body: { tenantId, learnerId, role, assignmentId },
  });
  expect(response.status, await response.clone().text()).toBe(200);
  return id;
}
export async function publish(xml = itemXml, tenant = "tenant_auth") {
  const zip = new JSZip();
  const png = xml.includes("stimulus.png");
  zip.file(
    "imsmanifest.xml",
    png ? manifestXml.replace("stimulus.svg", "stimulus.png") : manifestXml,
  );
  zip.file("items/item-1.xml", xml);
  if (png)
    zip.file(
      "assets/stimulus.png",
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      { base64: true },
    );
  else zip.file("assets/stimulus.svg", stimulusSvg);
  const bytes = await zip.generateAsync({ type: "arraybuffer" });
  const response = await runtimeWorker.fetch(
    new Request(`${origin}/internal/publish?assessmentSlug=auth-${crypto.randomUUID()}`, {
      method: "POST",
      headers: {
        "x-harbor-admin-key": env.HARBOR_ADMIN_KEY ?? "",
        "x-harbor-tenant-id": tenant,
        "x-harbor-package-name": "authorization.zip",
        "content-type": "application/zip",
      },
      body: bytes,
    }),
    runtimeEnv,
    createExecutionContext(),
  );
  expect(response.status).toBe(201);
  const body: unknown = await response.json();
  if (
    !body ||
    typeof body !== "object" ||
    !("assessmentId" in body) ||
    typeof body.assessmentId !== "string" ||
    !("assessmentVersionId" in body) ||
    typeof body.assessmentVersionId !== "string"
  )
    throw new Error("Invalid publication fixture");
  return { assessmentId: body.assessmentId, assessmentVersionId: body.assessmentVersionId };
}
export async function assignment(xml = itemXml, tenant = "tenant_auth") {
  const published = await publish(xml, tenant);
  const assignmentId = `assignment_${crypto.randomUUID()}`;
  const response = await request("/internal/assignments", {
    method: "POST",
    admin: true,
    body: {
      ...published,
      assignmentId,
      title: "Lab exam",
      status: "active",
      actor: { role: "system", actorId: "fixture" },
      policySnapshot: {
        reportingTimezone: "America/New_York",
        maxAttempts: 1,
        timeLimitSeconds: 1800,
        gracePeriodSeconds: 300,
        navigationMode: "linear",
        standaloneAllowed: true,
        iframeAllowed: false,
        allowedEmbedOrigins: [],
        secureBrowserRequired: false,
      },
    },
  });
  expect(response.status, await response.clone().text()).toBe(201);
  return { ...published, assignmentId };
}
export async function setup(ids: string[], xml = itemXml, tenant = "tenant_auth") {
  const manager = await identity(tenant);
  await grant(manager.learner.id, "assessment-manager", null, tenant);
  const exam = await assignment(xml, tenant);
  const path = "/api/instructor/assignments/" + exam.assignmentId;
  for (const id of ids)
    await env.HARBOR_DB.prepare(
      "INSERT INTO assignment_learner_targets (id,assignment_id,learner_id,created_at) VALUES (?,?,?,?)",
    )
      .bind(crypto.randomUUID(), exam.assignmentId, id, new Date().toISOString())
      .run();
  const read = async (schedule?: ExamSchedule) => {
    const response = await request(path + "/schedule", {
      cookie: manager.cookie,
      ...(schedule ? { method: "POST", body: { action: "publish", plan: schedule } } : {}),
    });
    expect(response.status, await response.clone().text()).toBe(200);
    return response.json<ScheduleWorkspace>();
  };
  const launch = (cookie: string) =>
    request("/api/launch/student", {
      cookie,
      method: "POST",
      body: { assignmentId: exam.assignmentId },
    });
  return { ...exam, path, manager, read, launch };
}
export function monitor(exam: Awaited<ReturnType<typeof setup>>, cookie = exam.manager.cookie) {
  const call = (body?: unknown) =>
    request(exam.path + "/supervision", { cookie, ...(body ? { body, method: "POST" } : {}) });
  async function read<T>(body?: unknown) {
    const res = await call(body);
    if (!res.ok) throw Error(res.status + " " + (await res.text()));
    return res.json<T>();
  }
  const apply = (id: string) => read<Intervention[]>({ kind: "apply", id, authorized: true });
  return {
    call,
    read,
    apply,
    status: () => read<Watch>(),
    preview: (body: object) =>
      read<Preview>({ kind: "preview", reason: "Power interruption", ...body }),
  };
}
export function event(
  boot: BootstrapPayload,
  sequenceNumber: number,
  type: string,
  payload: unknown,
) {
  const attemptId = boot.attemptId;
  return request("/api/attempts/" + attemptId + "/events", {
    method: "POST",
    body: {
      attemptId,
      sequenceNumber,
      clientSessionId: "monitor-client",
      clientTimestamp: new Date().toISOString(),
      eventId: "ev" + sequenceNumber,
      idempotencyKey: "idem" + sequenceNumber,
      itemRef: boot.session.currentItemRef,
      type,
      payload,
    },
  });
}
export function answers(boot: BootstrapPayload) {
  const itemId = boot.session.currentItemRef.itemId;
  return {
    requestedAt: new Date().toISOString(),
    submissionMaterialization: {
      itemOrder: [itemId],
      testState: null,
      partStates: {},
      sectionStates: {},
      items: {
        [itemId]: {
          itemId,
          itemIdentifier: "item-1",
          itemTitle: "Question",
          capturedAt: null,
          responseVariables: [{ identifier: "RESPONSE", value: "A" }],
          outcomeVariables: [],
          validationMessages: [],
        },
      },
    },
  };
}
