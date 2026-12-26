import { type AccessMatrix, accessStatement } from "@harbor/attempt-protocol";
import {
  frameworkTemplate,
  type AccreditationWorkspace,
  reconcile,
  deviceStatus,
  type ContinuationReport,
} from "@harbor/attempt-protocol";
import { guardClose } from "../src/continuation/ledger";
import type {
  SupportQueue,
  SupportDetail,
  StudentTicket,
  InstitutionWorkspace,
  InstitutionPreview,
  TimingPreview,
} from "@harbor/attempt-protocol";
import { http } from "msw/http";
import { network } from "./network";
import { jwtVerify, SignJWT } from "jose";
import { createMessageBatch } from "cloudflare:test";
import {
  buildSubmitFinalizationEnvelope,
  consumeSubmitFinalizationBatch,
  SUBMIT_FINALIZATION_QUEUE_NAME,
} from "../src/queues/submit-finalization";
import type { CommitAttemptEventReceipt } from "@harbor/attempt-protocol";
import scoredQuestion from "../../../tests/fixtures/qti/presidents-sampler-demo/items/item-1.xml?raw";
import {
  totals,
  type Watch,
  type Preview,
  type Intervention,
  type HelpState,
} from "@harbor/attempt-protocol";
import {
  buildGeneratedSafeExamBrowserSettings,
  computeSafeExamBrowserConfigKeyHash,
} from "../src/security/generated-safe-exam-browser-config";
import {
  HARBOR_SAFE_EXAM_BROWSER_JS_CONFIG_KEY_HASH_HEADER,
  HARBOR_SAFE_EXAM_BROWSER_JS_PROOF_URL_HEADER,
} from "../src/security/safe-exam-browser";
import {
  filterChecks,
  readinessCsv,
  type CheckRow,
  type StudentCheck,
  type BootstrapPayload,
  type BootstrapEnvelope,
} from "@harbor/attempt-protocol";
import { waitOnExecutionContext } from "cloudflare:test";
import {
  createSafeExamBrowserConfigKeyRequestHash,
  SAFE_EXAM_BROWSER_CONFIG_KEY_HASH_HEADER,
} from "../src/security/safe-exam-browser";
import type { ExamSchedule, ScheduleWorkspace, Sitting } from "@harbor/attempt-protocol";
import { seedAuthoritativeResult } from "./history-fixture";
import { makeupFor } from "../src/scheduling/store";
import JSZip from "jszip";
import { applyD1Migrations, createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { createAttemptEntry } from "../src/launch/create-preview-attempt";
import runtimeWorker, { type Env } from "../src/index";
import {
  ensureLearnerIdentity,
  createHarborSession,
  buildSessionCookieHeader,
} from "../src/routes/auth/session";
import { STAFF_ROUTES, matchStaffRoute } from "../src/staff/routes";
import { createInstructorRoutes } from "../src/routes/instructor/index";
import { createOneRosterPreview } from "../src/provisioning/oneroster-rest-preview";
import manifestXml from "../../../tests/fixtures/qti/basic-assessment/imsmanifest.xml?raw";
import itemXml from "../../../tests/fixtures/qti/basic-assessment/items/item-1.xml?raw";
import stimulusSvg from "../../../tests/fixtures/qti/basic-assessment/assets/stimulus.svg?raw";

const runtimeEnv: Env = {
  ...env,
  ALLOW_UNSAFE_LOCAL_INSTRUCTOR_AUTH: undefined,
  ALLOW_UNSAFE_LOCAL_INTERNAL_API: undefined,
  ALLOW_UNSAFE_LOCAL_INSTITUTIONAL_AUTH: undefined,
};
const origin = "https://lab.example";
async function request(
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
async function identity(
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
async function grant(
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
async function publish(xml = itemXml) {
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
        "x-harbor-tenant-id": "tenant_auth",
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
async function assignment(xml = itemXml) {
  const published = await publish(xml);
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
beforeEach(async () => {
  await applyD1Migrations(env.HARBOR_DB, env.TEST_MIGRATIONS);
  await env.HARBOR_DB.exec(
    "DELETE FROM support_cases; DELETE FROM support_settings; DELETE FROM support_incidents; DELETE FROM support_exports; DELETE FROM institution_history; DELETE FROM institution_grants; DELETE FROM institution_policies; DELETE FROM institution_exams; DELETE FROM institution_sections; DELETE FROM institution_courses; DELETE FROM institution_units; DELETE FROM staff_access_events; DELETE FROM staff_grants; DELETE FROM harbor_sessions; DELETE FROM learner_identities; DELETE FROM harbor_learners;",
  );
});
describe("staff authorization boundary", () => {
  it("maps every registered instructor route and fails unknown management operations closed", async () => {
    const router = createInstructorRoutes({
      oneRosterPreview: createOneRosterPreview({ fetcher: fetch }),
    });
    for (const actual of router.routes) {
      if (actual.method === "ALL") continue;
      expect(
        matchStaffRoute(actual.method, actual.path),
        `${actual.method} ${actual.path}`,
      ).not.toBeNull();
    }
    const staff = await identity();
    await grant(staff.learner.id, "tenant-administrator");
    expect(
      (await request("/api/instructor/new-unmapped-operation", { cookie: staff.cookie })).status,
    ).toBe(403);
  });
  it("denies every management route to candidates, including their own tenant", async () => {
    const candidate = await identity();
    for (const route of STAFF_ROUTES) {
      const path = route.path.replace(/:[A-Za-z]+/g, "fixture");
      const response = await request(`/api/instructor${path}`, {
        method: route.method,
        body:
          route.method === "GET"
            ? undefined
            : { actor: { role: "tenant-administrator", actorId: candidate.learner.id } },
        cookie: candidate.cookie,
      });
      expect(response.status, `${route.method} ${path}`).toBe(403);
    }
    expect((await request("/api/instructor/assignments")).status).toBe(401);
    await env.HARBOR_DB.prepare("UPDATE harbor_sessions SET expires_at = ? WHERE id = ?")
      .bind("2020-01-01T00:00:00.000Z", candidate.session.id)
      .run();
    expect(
      (await request("/api/instructor/assignments", { cookie: candidate.cookie })).status,
    ).toBe(401);
  });
  it("requires explicit privileged provisioning, rejects cross-tenant/scopeless grants, and never reactivates revoked grants", async () => {
    const candidate = await identity();
    const id = `grant_${crypto.randomUUID()}`;
    const command = {
      tenantId: "tenant_auth",
      learnerId: candidate.learner.id,
      role: "tenant-administrator",
    };
    expect(
      (
        await request(`/internal/staff/grants/${id}`, {
          method: "PUT",
          body: command,
          runtime: { ...runtimeEnv, ALLOW_UNSAFE_LOCAL_INTERNAL_API: "true" },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await request(`/internal/staff/grants/${id}`, {
          method: "PUT",
          body: command,
          cookie: candidate.cookie,
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await request(`/internal/staff/grants/${id}`, {
          method: "PUT",
          admin: true,
          body: { ...command, tenantId: "other" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(`/internal/staff/grants/${id}`, {
          method: "PUT",
          admin: true,
          body: { ...command, role: "invigilator" },
        })
      ).status,
    ).toBe(400);
    expect(
      (await request(`/internal/staff/grants/${id}`, { method: "PUT", admin: true, body: command }))
        .status,
    ).toBe(200);
    expect(
      (await request(`/internal/staff/grants/${id}`, { method: "PUT", admin: true, body: command }))
        .status,
    ).toBe(200);
    expect(
      (await request(`/internal/staff/grants/${id}`, { method: "DELETE", admin: true })).status,
    ).toBe(200);
    expect(
      (await request(`/internal/staff/grants/${id}`, { method: "PUT", admin: true, body: command }))
        .status,
    ).toBe(409);
  });
  it("records rejected privileged grant requests without their credentials or body", async () => {
    const staff = await identity();
    const body = {
      tenantId: "tenant_auth",
      learnerId: staff.learner.id,
      role: "tenant-administrator",
      unrecognized: "must-not-be-logged",
    };
    expect(
      (await request("/internal/staff/grants/audit-rejection", { method: "PUT", body })).status,
    ).toBe(401);
    expect(
      (
        await request("/internal/staff/grants/audit-rejection", {
          method: "PUT",
          body,
          adminKey: "incorrect-admin-credential",
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await request("/internal/staff/grants/audit-rejection", {
          method: "PUT",
          body,
          admin: true,
        })
      ).status,
    ).toBe(400);
    expect(
      (await request("/internal/staff/grants/no-such-grant", { method: "DELETE", admin: true }))
        .status,
    ).toBe(404);
    const events = await env.HARBOR_DB.prepare(
      "SELECT operation,outcome,response_status FROM staff_access_events ORDER BY rowid",
    ).all();
    expect(events.results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          operation: "staff-grant.access",
          outcome: "denied",
          response_status: 401,
        }),
        expect.objectContaining({
          operation: "staff-grant.create",
          outcome: "failed",
          response_status: 400,
        }),
        expect.objectContaining({
          operation: "staff-grant.revoke",
          outcome: "failed",
          response_status: 404,
        }),
      ]),
    );
    expect(
      events.results.filter((row) => row.outcome === "denied" && row.response_status === 401),
    ).toHaveLength(2);
    const serialized = JSON.stringify(events.results);
    expect(serialized).not.toContain("must-not-be-logged");
    expect(serialized).not.toContain(env.HARBOR_ADMIN_KEY ?? "missing-credential");
  });
  it("checks grants afresh on the next request and records safe outcomes", async () => {
    const staff = await identity();
    const id = await grant(staff.learner.id, "tenant-administrator");
    expect((await request("/api/instructor/assignments", { cookie: staff.cookie })).status).toBe(
      200,
    );
    expect(
      (await request(`/internal/staff/grants/${id}`, { method: "DELETE", admin: true })).status,
    ).toBe(200);
    expect((await request("/api/instructor/assignments", { cookie: staff.cookie })).status).toBe(
      403,
    );
    const rows = await env.HARBOR_DB.prepare(
      "SELECT actor_id,actor_role,outcome,response_status FROM staff_access_events WHERE actor_id = ? ORDER BY rowid",
    )
      .bind(staff.learner.id)
      .all();
    expect(rows.results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          actor_id: staff.learner.id,
          actor_role: "tenant-administrator",
          outcome: "completed",
          response_status: 200,
        }),
        expect.objectContaining({
          actor_id: staff.learner.id,
          outcome: "denied",
          response_status: 403,
        }),
      ]),
    );
    const evidence = JSON.stringify(rows.results);
    expect(evidence).not.toContain(staff.cookie);
    expect(evidence).not.toContain(env.BOOTSTRAP_SIGNING_SECRET);
  });
  it("limits invigilators to granted assignments and scorers to scoring authority", async () => {
    const a = await assignment();
    const b = await assignment();
    const staff = await identity();
    await grant(staff.learner.id, "invigilator", a.assignmentId);
    const invigilatorCapabilities = await request(
      `/api/instructor/assignments/${a.assignmentId}/capabilities`,
      { cookie: staff.cookie },
    );
    expect(invigilatorCapabilities.status).toBe(200);
    expect(await invigilatorCapabilities.json()).toEqual({
      assignmentId: a.assignmentId,
      canOperateExam: true,
      canReadResults: false,
      canScoreResults: false,
      canReviewIntegrity: false,
      canManageAccommodations: false,
    });
    const list = await request("/api/instructor/assignments", { cookie: staff.cookie });
    expect(list.status).toBe(200);
    expect(await list.json()).toMatchObject({ assignments: [{ assignmentId: a.assignmentId }] });
    expect(
      (await request(`/api/instructor/assignments/${a.assignmentId}`, { cookie: staff.cookie }))
        .status,
    ).toBe(200);
    expect(
      (await request(`/api/instructor/assignments/${b.assignmentId}`, { cookie: staff.cookie }))
        .status,
    ).toBe(403);
    expect(
      (
        await request(`/api/instructor/assignments/${a.assignmentId}/close`, {
          method: "POST",
          cookie: staff.cookie,
        })
      ).status,
    ).toBe(403);
    const followPath = `/api/instructor/assignments/${a.assignmentId}/follow-up`;
    for (const method of ["GET", "POST"])
      expect((await request(followPath, { cookie: staff.cookie, method })).status).toBe(403);
    const reportPath = `/api/instructor/assignments/${a.assignmentId}/performance-report`;
    expect((await request(reportPath, { cookie: staff.cookie })).status).toBe(403);
    expect((await request(reportPath + "?pdf=APR-12345678", { cookie: staff.cookie })).status).toBe(
      403,
    );
    expect(
      (await request(reportPath, { cookie: staff.cookie, method: "POST", body: {} })).status,
    ).toBe(403);
    const reviewPath = `/api/instructor/assignments/${a.assignmentId}/exam-review`;
    expect((await request(reviewPath, { cookie: staff.cookie })).status).toBe(403);
    expect(
      (
        await request(reviewPath, {
          cookie: staff.cookie,
          method: "POST",
          body: { type: "finish" },
        })
      ).status,
    ).toBe(403);
    const corrections = `/api/instructor/assignments/${a.assignmentId}/score-amendments`;
    expect(
      (await request(corrections + "/options?itemId=item-1", { cookie: staff.cookie })).status,
    ).toBe(403);
    for (const operation of ["preview", "amendment/deactivate"]) {
      expect(
        (
          await request(corrections + "/" + operation, {
            method: "POST",
            cookie: staff.cookie,
            body: {},
          })
        ).status,
      ).toBe(403);
    }
    expect(
      (
        await request(`/api/instructor/assignments/${a.assignmentId}/score-amendments`, {
          method: "POST",
          cookie: staff.cookie,
          body: {},
        })
      ).status,
    ).toBe(403);
    expect(
      (await request("/api/instructor/provisioning/runs", { cookie: staff.cookie })).status,
    ).toBe(403);
    const scorer = await identity();
    await grant(scorer.learner.id, "scorer", a.assignmentId);
    const evidence = "/api/instructor/competency-evidence";
    expect((await request(evidence, { cookie: staff.cookie })).status).toBe(403);
    const catalog = await request(evidence, { cookie: scorer.cookie });
    expect(await catalog.json()).toMatchObject({ assignments: [{ id: a.assignmentId }] });
    for (const operation of [
      "compare",
      "export",
      "action",
      "download",
      "annual-catalog",
      "annual-preview",
      "annual-approve",
      "annual-download",
    ]) {
      const response = await request(evidence, {
        method: "POST",
        cookie: scorer.cookie,
        body: {
          operation,
          assignmentIds: [a.assignmentId, b.assignmentId],
          section: null,
          from: "2026-01-01",
          to: "2026-12-31",
          policy: "first",
          competency: "fake",
        },
      });
      expect(response.status).toBe(403);
    }
    const scorerCapabilities = await request(
      `/api/instructor/assignments/${a.assignmentId}/capabilities`,
      { cookie: scorer.cookie },
    );
    expect(scorerCapabilities.status).toBe(200);
    expect(await scorerCapabilities.json()).toEqual({
      assignmentId: a.assignmentId,
      canOperateExam: false,
      canReadResults: true,
      canScoreResults: true,
      canReviewIntegrity: false,
      canManageAccommodations: false,
    });
    expect(
      (
        await request(`/api/instructor/manual-scoring?assignmentId=${a.assignmentId}`, {
          cookie: scorer.cookie,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(`/api/instructor/manual-scoring?assignmentId=${b.assignmentId}`, {
          cookie: scorer.cookie,
        })
      ).status,
    ).toBe(403);
    expect(
      (await request("/api/instructor/manual-scoring", { cookie: scorer.cookie })).status,
    ).toBe(403);
  });
  it("allows an assigned invigilator intervention and binds its timeline actor to the session", async () => {
    const a = await assignment();
    const b = await assignment();
    const invigilator = await identity();
    await grant(invigilator.learner.id, "invigilator", a.assignmentId);
    const attempt = await createAttemptEntry({
      db: env.HARBOR_DB,
      bucket: env.CONTENT_BUCKET,
      assessmentVersionId: a.assessmentVersionId,
      assignmentId: a.assignmentId,
      launch: {
        mode: "preview",
        actor: { kind: "preview-operator", id: "candidate-fixture", displayName: "Candidate" },
      },
    });
    const action = {
      actionId: crypto.randomUUID(),
      type: "extend-time",
      additionalTimeSeconds: 120,
      reason: "Workstation recovery",
      effectiveAt: new Date().toISOString(),
      actor: { role: "system", actorId: "forged", displayName: "Forged" },
    };
    const applied = await request(`/api/instructor/attempts/${attempt.attemptId}/actions`, {
      method: "POST",
      cookie: invigilator.cookie,
      body: action,
    });
    expect(applied.status, await applied.clone().text()).toBe(200);
    const transferAction = {
      actionId: crypto.randomUUID(),
      type: "transfer-workstation",
      identityVerified: true,
      clientSessionId: "replacement-secret-code",
      reason: "Verified replacement workstation",
      effectiveAt: new Date().toISOString(),
      actor: { role: "system", actorId: "forged" },
    };
    expect(
      (
        await request(`/api/instructor/attempts/${attempt.attemptId}/actions`, {
          method: "POST",
          cookie: invigilator.cookie,
          body: { ...transferAction, identityVerified: false },
        })
      ).status,
    ).toBe(400);
    const transfer = await request(`/api/instructor/attempts/${attempt.attemptId}/actions`, {
      method: "POST",
      cookie: invigilator.cookie,
      body: transferAction,
    });
    expect(transfer.status).toBe(200);
    const duplicateTransfer = await request(
      `/api/instructor/attempts/${attempt.attemptId}/actions`,
      { method: "POST", cookie: invigilator.cookie, body: transferAction },
    );
    expect(duplicateTransfer.status).toBe(200);
    const scorer = await identity();
    await grant(scorer.learner.id, "scorer", a.assignmentId);
    expect(
      (
        await request(`/api/instructor/attempts/${attempt.attemptId}/actions`, {
          method: "POST",
          cookie: scorer.cookie,
          body: transferAction,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(`/api/instructor/attempts/${attempt.attemptId}/actions`, {
          method: "POST",
          cookie: invigilator.cookie,
          body: { ...transferAction, clientSessionId: "changed-code" },
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(`/api/instructor/attempts/${attempt.attemptId}/actions`, {
          method: "POST",
          cookie: invigilator.cookie,
          body: {
            ...transferAction,
            actionId: crypto.randomUUID(),
            clientSessionId: "next-replacement",
          },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(`/api/instructor/attempts/${attempt.attemptId}/actions`, {
          method: "POST",
          cookie: invigilator.cookie,
          body: transferAction,
        })
      ).status,
    ).toBe(409);
    const timeline = await request(`/api/instructor/attempts/${attempt.attemptId}/timeline`, {
      cookie: invigilator.cookie,
    });
    expect(timeline.status).toBe(200);
    expect(await timeline.clone().text()).not.toContain("replacement-secret-code");
    expect(await timeline.json()).toMatchObject({
      entries: expect.arrayContaining([
        expect.objectContaining({
          eventType: "override",
          actor: {
            role: "invigilator",
            actorId: invigilator.learner.id,
            displayName: invigilator.learner.displayName,
          },
          reason: "Workstation recovery",
        }),
      ]),
    });
    const other = await createAttemptEntry({
      db: env.HARBOR_DB,
      bucket: env.CONTENT_BUCKET,
      assessmentVersionId: b.assessmentVersionId,
      assignmentId: b.assignmentId,
      launch: {
        mode: "preview",
        actor: { kind: "preview-operator", id: "other-candidate", displayName: "Candidate" },
      },
    });
    expect(
      (
        await request(`/api/instructor/attempts/${other.attemptId}/actions`, {
          method: "POST",
          cookie: invigilator.cookie,
          body: action,
        })
      ).status,
    ).toBe(403);
  });
  it("derives command actor from authenticated manager and rejects cross-tenant access", async () => {
    const a = await assignment();
    const manager = await identity();
    await grant(manager.learner.id, "assessment-manager");
    const capabilities = await request(
      `/api/instructor/assignments/${a.assignmentId}/capabilities`,
      { cookie: manager.cookie },
    );
    expect(capabilities.status).toBe(200);
    expect(await capabilities.json()).toEqual({
      assignmentId: a.assignmentId,
      canOperateExam: true,
      canReadResults: true,
      canScoreResults: false,
      canReviewIntegrity: true,
      canManageAccommodations: true,
    });
    const response = await request("/api/instructor/assignments", {
      method: "POST",
      cookie: manager.cookie,
      body: {
        assignmentId: `managed_${crypto.randomUUID()}`,
        assessmentId: a.assessmentId,
        assessmentVersionId: a.assessmentVersionId,
        title: "Managed exam",
        policySnapshot: {
          reportingTimezone: "America/New_York",
          maxAttempts: 1,
          navigationMode: "linear",
          standaloneAllowed: true,
          iframeAllowed: false,
          allowedEmbedOrigins: [],
          secureBrowserRequired: false,
        },
        actor: { role: "system", actorId: "forged", displayName: "Forged" },
      },
    });
    expect(response.status, await response.clone().text()).toBe(201);
    expect(await response.json()).toMatchObject({
      createdBy: {
        role: "assessment-manager",
        actorId: manager.learner.id,
        displayName: manager.learner.displayName,
      },
    });
    expect(
      (
        await request(`/api/instructor/assignments/${a.assignmentId}/score-amendments`, {
          method: "POST",
          cookie: manager.cookie,
          body: {},
        })
      ).status,
    ).toBe(403);
    const outsider = await identity("tenant_other");
    await grant(outsider.learner.id, "tenant-administrator", null, "tenant_other");
    expect(
      (await request(`/api/instructor/assignments/${a.assignmentId}`, { cookie: outsider.cookie }))
        .status,
    ).toBe(404);
    const failure = await env.HARBOR_DB.prepare(
      "SELECT outcome,response_status FROM staff_access_events WHERE actor_id = ? ORDER BY rowid DESC LIMIT 1",
    )
      .bind(outsider.learner.id)
      .first();
    expect(failure).toMatchObject({ outcome: "failed", response_status: 404 });
  });
  it("blocks institutional demo routes on deployed origins and rejects demo sessions as staff", async () => {
    for (const path of [
      "/api/auth/institutional/login?profile=demo-student",
      "/api/auth/institutional/callback?state=fixture&code=fixture",
      "/internal/mock-institutional/authorize?state=fixture",
    ]) {
      const response = await request(path, {
        admin: path.startsWith("/internal/"),
        runtime: { ...runtimeEnv, ALLOW_UNSAFE_LOCAL_INSTITUTIONAL_AUTH: "true" },
      });
      expect(response.status, path).toBe(503);
    }
    const demo = await identity(
      "tenant_auth",
      crypto.randomUUID(),
      "https://institution.harbor.local",
    );
    await grant(demo.learner.id, "tenant-administrator");
    expect((await request("/api/instructor/assignments", { cookie: demo.cookie })).status).toBe(
      403,
    );
  });
  it("rejects expired grants and local demo bypass on deployed origins", async () => {
    const staff = await identity();
    const id = await grant(staff.learner.id, "tenant-administrator");
    await env.HARBOR_DB.prepare("UPDATE staff_grants SET expires_at = ? WHERE id = ?")
      .bind("2020-01-01T00:00:00.000Z", id)
      .run();
    expect((await request("/api/instructor/assignments", { cookie: staff.cookie })).status).toBe(
      403,
    );
    expect(
      (
        await request("/api/instructor/assignments", {
          runtime: { ...runtimeEnv, ALLOW_UNSAFE_LOCAL_INSTRUCTOR_AUTH: "true" },
        })
      ).status,
    ).toBe(503);
  });
});

describe("scheduled administrations with authenticated users", () => {
  const wall = (minutes: number) =>
    new Date(Date.now() + minutes * 60000).toISOString().slice(0, 16);
  const sitting = (name: string, learner: string): Sitting => ({
    name,
    mode: "on-site",
    capacity: 10,
    opens: wall(-10),
    lastStart: wall(20),
    close: "",
    instructions: "Enter " + name,
    learners: [learner],
    supervisors: [],
  });
  const plan = (...rooms: Sitting[]): ExamSchedule => ({
    zone: "UTC",
    rooms,
    originalId: "",
    gradePolicy: "",
  });
  async function setup(ids: string[], xml = itemXml) {
    const manager = await identity();
    await grant(manager.learner.id, "assessment-manager");
    const exam = await assignment(xml);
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
  async function campusFixture() {
    const admin = await identity();
    await grant(admin.learner.id, "tenant-administrator");
    const endpoint = "/api/institution";
    async function invoke(
      command?: Record<string, unknown>,
      token?: string,
      cookie = admin.cookie,
      status = 200,
    ) {
      const response = await request(endpoint, {
        cookie,
        ...(command ? { method: "POST", body: { command, token } } : {}),
      });
      expect(response.status, await response.clone().text()).toBe(status);
      return response;
    }
    async function preview(command: Record<string, unknown>) {
      return (await invoke(command)).json<InstitutionPreview>();
    }
    async function apply(command: Record<string, unknown>) {
      const before = await preview(command);
      expect(before.errors).toEqual([]);
      return (await invoke(command, before.token)).json<InstitutionWorkspace>();
    }
    async function create(
      kind: string,
      name: string,
      parent = "",
      period = "",
      owner = admin.learner.id,
    ) {
      const data = await apply({ operation: "create", kind, name, parent, period, owner });
      return data.units.find(
        (u) => u.name === name && u.parent === (parent || null) && u.period === (period || null),
      )!.id;
    }
    const school = await create("school", "Engineering"),
      period = await create("period", "2028");
    const program = await create("program", "BEng", school),
      group = await create("cohort", "Engineering 2028", program, period);
    const course = await create("course", "STAT", school, period);
    return { invoke, preview, apply, create, school, period, program, group, course, admin };
  }
  it("keeps unpublished reviews private and checks program membership again for archived copies", async () => {
    const { admin, group, apply, program, create, period } = await campusFixture();
    const other = await create("cohort", "Other", program, period);
    const contributor = await identity(),
      reader = await identity(),
      chair = await identity();
    const call = (body: Record<string, unknown>, cookie = admin.cookie) =>
      request("/api/accreditation", { cookie, method: "POST", body: { program: group, ...body } });
    const view = async (body: Record<string, unknown>, cookie = admin.cookie) => {
      const r = await call(body, cookie);
      expect(r.status, await r.clone().text()).toBe(200);
      return r.json<AccreditationWorkspace>();
    };
    const open = { operation: "view" };
    expect((await call(open, reader.cookie)).status).toBe(403);
    await view({ operation: "member", role: "Reader", actor: reader.learner.id });
    await view({ operation: "member", role: "Contributor", actor: contributor.learner.id });
    const raw = frameworkTemplate;
    const { preview } = await view({ operation: "preview", raw });
    const { selected: cycle } = await view({
      operation: "create",
      raw,
      preview: JSON.stringify(preview),
      approved: "yes",
      name: "Engineering",
      edition: "A",
      reference: "Handbook",
      owner: "Coordinator",
      committee: "Private board",
      cohort: "Senior",
      from: "2026-01-01",
      to: "2028-12-31",
      due: "2028-12-31",
      checkpoints: "2028-12-31",
      target: 80,
    });
    expect((await view(open, reader.cookie)).cycles).toEqual([]);
    expect((await call({ ...open, program: other, cycle })).status).toBe(404);
    expect((await call({ ...open, program: other }, contributor.cookie)).status).toBe(403);
    const map = {
      operation: "record",
      cycle,
      code: "DATA",
      action: "Map",
      coverage: "Taught",
      mapping: "STAT",
      edition: "2027",
      reason: "Internal review",
    };
    await view(map, contributor.cookie);
    expect((await call({ ...map, action: "Close" }, contributor.cookie)).status).toBe(403);
    await apply({ operation: "grant", role: "approver", scope: program, actor: chair.learner.id });
    const signed = await view({ operation: "publish", cycle, approved: "yes" }, chair.cookie);
    expect(signed.rows[0].history[0].reason).toBe("Internal review");
    const external = await view(open, reader.cookie);
    expect(external.editions).toHaveLength(1);
    expect(external.rows).toEqual([]);
    expect(JSON.stringify(external)).not.toMatch(/Internal review|Private board/);
    expect((await call(map, reader.cookie)).status).toBe(403);
    const archive = { operation: "download", cycle, id: external.editions[0].id };
    expect((await call(archive, reader.cookie)).status).toBe(200);
    await view({ operation: "member", role: "Revoke", actor: reader.learner.id });
    expect((await call(archive, reader.cookie)).status).toBe(403);
  });
  it("accounts for an offline room of 200 through a late device and guards closure", async () => {
    const exam = await setup([], itemXml.replace("stimulus.svg", "stimulus.png")),
      id = exam.assignmentId,
      db = env.HARBOR_DB;
    const path = exam.path + "/continuation";
    expect((await request(path, { cookie: (await identity()).cookie })).status).toBe(403);
    async function read(body?: Record<string, unknown>, status = 200) {
      const res = await request(path, {
        cookie: exam.manager.cookie,
        ...(body ? { method: "POST", body } : {}),
      });
      expect(res.status, await res.clone().text()).toBe(status);
      return res.json<ContinuationReport>();
    }
    const configure = {
      action: "policy",
      minutes: 40,
      reason: "Return the locked computer to the room lead.",
    };
    const update = async (remote: number) =>
      db
        .prepare(
          `UPDATE assignments SET policy_snapshot_json=json_set(policy_snapshot_json,'$.navigationMode','free','$.timeLimitSeconds',7200,'$.secureBrowserRequired',json(?)) WHERE id=?`,
        )
        .bind(remote ? "true" : "false", id)
        .run();
    await update(1);
    expect((await read()).issues.join()).toContain("secure browser");
    await read(configure, 409);
    await update(0);
    expect((await read()).issues).toEqual([]);
    const plan = await read(configure);
    expect(plan.policy?.minutes).toBe(40);
    await db
      .prepare(`WITH RECURSIVE series(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM series WHERE i<200)
      INSERT INTO harbor_learners(id,tenant_id,display_name,created_at,updated_at) SELECT 'offline-'||i,'tenant_auth','Student '||i,datetime('now'),datetime('now') FROM series`)
      .run();
    await db
      .prepare(`INSERT INTO attempt_entries(id,assessment_version_id,launch_mode,actor_kind,actor_id,delivery_policy_snapshot,manifest_object_key,current_item_id,current_item_href,created_at,assignment_id)
      SELECT 'try-'||l.id,a.assessment_version_id,'institutional-sso','student-learner',l.id,'{}','m','i','i.xml',datetime('now'),a.id FROM harbor_learners l JOIN assignments a ON a.id=? WHERE l.id LIKE 'offline-%'`)
      .bind(id)
      .run();
    await db
      .prepare(
        `INSERT INTO continuation_devices SELECT id,?,actor_id,datetime('now'),datetime('now','+2 hours'),'1' FROM attempt_entries WHERE assignment_id=?`,
      )
      .bind(plan.policy!.revision, id)
      .run();
    await read(configure, 409);
    const first = await read();
    expect(first.rows).toHaveLength(200);
    expect(reconcile(first.rows).confirmed).toBe(0);
    for (let i = 1; i <= 12; i++)
      await read({
        action: "Local finish reported",
        learner: "offline-" + i,
        reason: "Reported to desk",
      });
    const receipt = async (filter: string) =>
      db
        .prepare(`INSERT INTO result_finalizations(id,attempt_id,assessment_version_id,assignment_id,source_receipt_id,source_sequence_number,status,materialized_from,submitted_at,created_at,updated_at)
      SELECT 'f'||id,id,assessment_version_id,assignment_id,'r'||id,2,'complete','submission',created_at,created_at,created_at FROM attempt_entries WHERE assignment_id=? AND cast(substr(actor_id,9) AS INTEGER) ${filter}`)
        .bind(id)
        .run();
    const grade = async () =>
      db
        .prepare(`INSERT INTO attempt_results(id,attempt_id,result_finalization_id,assessment_version_id,assignment_id,source_receipt_id,status,summary_source,submitted_at,finalized_at,created_at,updated_at)
      SELECT 'g'||id,attempt_id,id,assessment_version_id,assignment_id,source_receipt_id,'complete','submission',created_at,created_at,created_at,created_at FROM result_finalizations WHERE assignment_id=? AND id NOT IN (SELECT result_finalization_id FROM attempt_results)`)
        .bind(id)
        .run();
    await receipt("<=11");
    const partial = (await read()).rows;
    expect(reconcile(partial)).toMatchObject({ confirmed: 11, graded: 0 });
    expect(deviceStatus(partial.find((r) => r.receipt)!)).toContain("grading pending");
    await receipt(">12");
    await grade();
    const late = reconcile((await read()).rows);
    expect(late).toMatchObject({
      confirmed: 199,
      graded: 199,
      outstanding: [
        { learner: "offline-12", exception: "Local finish reported", receipt: null, result: null },
      ],
    });
    await expect(guardClose(db, id)).rejects.toThrow(/outstanding/);
    await read({ action: "decision", reason: "Room closed with workstation held by lead" });
    await guardClose(db, id);
    await read({
      action: "Disputed recovery",
      learner: "offline-12",
      reason: "Need to verify receipt",
    });
    await expect(guardClose(db, id)).rejects.toThrow(/outstanding/);
    await receipt("=12");
    await grade();
    expect(reconcile((await read()).rows).outstanding).toHaveLength(1);
    const end = await read({
      action: "Resolved by review",
      learner: "offline-12",
      reason: "Matched original receipt",
    });
    expect(reconcile(end.rows)).toEqual({ confirmed: 200, graded: 200, outstanding: [] });
    await guardClose(db, id);
  });
  it("runs seven support conversations, one room recovery and a private handoff without changing exam authority", async () => {
    const { apply, create, school, group, course, admin } = await campusFixture();
    const other = await create("school", "Design");
    const [agent, next, outsider] = await Promise.all([identity(), identity(), identity()]);
    for (const [staff, scope] of [
      [agent, school],
      [next, school],
      [outsider, other],
    ] as const)
      await apply({ operation: "grant", role: "support", actor: staff.learner.id, scope });
    const students = await Promise.all(Array.from({ length: 7 }, () => identity()));
    const ids = students.map((s) => s.learner.id);
    const exam = await setup(ids);
    const assignment = exam.assignmentId;
    await apply({ operation: "roster", scope: group, people: ids });
    await apply({ operation: "map", scope: course, cohorts: [group], sections: [group] });
    await apply({ operation: "place", scope: course, assignment, expected: "2028-05-07" });
    const room = sitting("B12", ids[3]);
    room.learners = ids.slice(3);
    const hall = sitting("Hall", ids[0]);
    hall.learners = ids.slice(0, 3);
    expect((await exam.read(plan(hall, room))).published).toBe(true);
    const desk = async (
      action: string,
      body: Record<string, unknown> = {},
      who = agent,
      status = 200,
    ) => {
      const r = await request("/api/support", {
        cookie: who.cookie,
        method: "POST",
        body: { action, ...body },
      });
      expect(r.status, await r.clone().text()).toBe(status);
      return r;
    };
    const help = async (i: number, send = true) => {
      const r = await request("/api/student/support", {
        cookie: students[i].cookie,
        method: "POST",
        body: {
          assignment,
          send,
          symptom: ["Cannot start", "Device check", "Provider check-in"][i] ?? "Connection lost",
          urgency: i < 3 ? "Blocked start" : "Timed interruption",
        },
      });
      expect(r.status, await r.clone().text()).toBe(200);
      return (await r.json<{ ticket: StudentTicket }>()).ticket;
    };
    const tickets = await Promise.all(students.map((_, i) => help(i)));
    const repeat = await help(0);
    expect(repeat.id).toBe(tickets[0].id);
    expect(repeat.messages).toHaveLength(2);
    const queue = async (who = agent) => (await desk("queue", {}, who)).json<SupportQueue>();
    expect((await queue()).cases).toHaveLength(7);
    expect((await queue(outsider)).cases).toEqual([]);
    const id = tickets[6].id;
    const detail = async (who = agent) => (await desk("detail", { id }, who)).json<SupportDetail>();
    expect((await detail()).metrics.first).toBeNull();
    expect((await request(exam.path + "/schedule", { cookie: agent.cookie })).status).toBe(403);
    await desk("settings", { target: 3, coverage: "08–12", retention: 7 }, agent, 403);
    await desk("settings", { target: 3, coverage: "08–12", retention: 7 }, admin);
    await desk("group", { id, ids: [repeat.id] }, agent, 400);
    await desk("group", { id, ids: tickets.slice(3, 6).map((t) => t.id) });
    await desk("broadcast", { id, text: "Room team is checking connectivity" });
    const linked = (await queue()).cases.filter((t) => t.incident);
    expect(linked).toHaveLength(4);
    expect(new Set(linked.map((t) => t.incident)).size).toBe(1);
    expect((await help(0, false)).messages).toHaveLength(2);
    for (const t of tickets.slice(3, 6))
      await desk("resolve", { id: t.id, text: "Resume on your device" });
    await desk("recover", { id });
    await desk("note", { id, text: "Private shift detail" });
    await desk("handoff", {
      id,
      owner: next.learner.id,
      team: "Site lead",
      text: "Replacement requested",
    });
    const handoff = await detail(next);
    expect(handoff.ticket).toMatchObject({
      owner: next.learner.id,
      resolved: null,
      recovered: expect.any(String),
    });
    expect(handoff.events.map((e) => e.detail)).toContain("Private shift detail");
    expect((await queue()).cases.filter((t) => t.resolved)).toHaveLength(3);
    const own = JSON.stringify(await help(6, false));
    expect(own).toContain("Room team");
    expect(own).not.toContain("Private");
    expect(own).not.toContain("Replacement");
    expect(own).not.toContain(ids[3]);
    for (const action of ["detail", "export"]) {
      await desk(action, { id }, outsider, 404);
      await desk(action, { id }, students[0], 403);
    }
    const bundle = await (await desk("export", { id })).text();
    expect(bundle).toContain("Connection lost");
    for (const secret of [
      ids[6],
      students[6].learner.displayName,
      "Private shift detail",
      "Replacement requested",
      "Room team",
      agent.learner.id,
    ])
      expect(bundle).not.toContain(secret);
    expect((await detail()).exports).toMatchObject([{ actor: agent.learner.id }]);
    await desk("accept", { id }, next);
    await desk("unblock", { id }, next);
    expect((await detail()).ticket).toMatchObject({ urgency: "Routine", resolved: null });
    await env.HARBOR_DB.prepare("UPDATE support_cases SET resolved='2000-01-01' WHERE id=?")
      .bind(tickets[4].id)
      .run();
    await desk("purge", {}, agent, 403);
    await desk("purge", {}, admin);
    expect((await queue()).cases).toHaveLength(6);
    expect(await help(4, false)).toBeUndefined();
    expect((await detail()).ticket.incident).toBeTruthy();
    await desk("resolve", { id, text: "Replacement ready" }, next);
    expect((await help(6)).id).toBe(id);
    expect((await detail()).metrics.reopened).toBe(1);
    await env.HARBOR_DB.prepare("UPDATE support_grants SET expires='2000-01-01' WHERE actor=?")
      .bind(agent.learner.id)
      .run();
    for (const action of ["detail", "export"]) await desk(action, { id }, agent, 403);
    expect((await detail(next)).ticket.resolved).toBeNull();
    await desk(
      "assist",
      { learner: ids[1], assignment, symptom: "Device check", urgency: "Blocked start" },
      next,
    );
    expect((await queue(next)).cases).toHaveLength(6);
  });
  it("partitions a shared offering, restricts the real room and removes access in the same session", async () => {
    const { invoke, apply, create, school, period, program, group, course } = await campusFixture();
    const design = await create("school", "Design");
    const other = await create("program", "BDes", design);
    const studio = await create("cohort", "Studio", other, period);
    const [a, b, manager, proctor, coordinator, advisor, outsider] = await Promise.all([
      identity(),
      identity(),
      identity(),
      identity(),
      identity(),
      identity(),
      identity("outside"),
    ]);
    const exam = await setup([a.learner.id, b.learner.id]);
    await invoke(undefined, undefined, outsider.cookie, 403);
    await invoke(
      { operation: "grant", scope: group, role: "advisor", actor: outsider.learner.id },
      undefined,
      undefined,
      400,
    );
    for (const [scope, who] of [
      [group, a.learner.id],
      [studio, b.learner.id],
    ] as const)
      await apply({ operation: "roster", scope, people: [who] });
    await apply({
      operation: "map",
      scope: course,
      cohorts: [group, studio],
      sections: [group, studio],
    });
    await apply({
      operation: "place",
      scope: course,
      assignment: exam.assignmentId,
      expected: "2028-05-07",
    });
    const assign = (role: string, scope: string, actor: string) =>
      apply({ operation: "grant", scope, role, actor, expires: "2099-01-01T00:00:00Z" });
    await assign("manager", school, manager.learner.id);
    await assign("scorer", program, manager.learner.id);
    const limited = await (
      await invoke(undefined, undefined, manager.cookie)
    ).json<InstitutionWorkspace>();
    expect(limited.members.map((m) => m.learner)).toEqual([a.learner.id]);
    expect(JSON.stringify(limited)).not.toContain(b.learner.id);
    await invoke(
      { operation: "grant", role: "manager", scope: design, actor: manager.learner.id },
      undefined,
      manager.cookie,
      403,
    );
    for (const path of [
      exam.path,
      exam.path + "/roster",
      exam.path + "/reporting",
      exam.path + "/report-exports/bundle",
      exam.path + "/score-amendments/export",
      exam.path + "/performance-report",
      exam.path + "/results",
      exam.path + "/schedule",
      "/api/instructor/learners",
    ])
      expect((await request(path, { cookie: manager.cookie })).status).toBe(403);
    await assign("advisor", other, advisor.learner.id);
    const advising = await request("/api/advising", {
      cookie: advisor.cookie,
      method: "POST",
      body: { action: "home" },
    });
    expect(await advising.json()).toMatchObject({ programs: [{ id: studio, role: "advisor" }] });
    await assign("coordinator", course, coordinator.learner.id);
    const record = await assign("invigilator", exam.assignmentId, proctor.learner.id);
    const roster = (cookie: string) => request(exam.path + "/roster", { cookie });
    expect((await roster(proctor.cookie)).status).toBe(403);
    const east = sitting("East", a.learner.id);
    east.supervisors = [proctor.learner.id];
    const release = await request(exam.path + "/schedule", {
      cookie: coordinator.cookie,
      method: "POST",
      body: { action: "publish", plan: plan(east, sitting("West", b.learner.id)) },
    });
    expect(await release.json()).toMatchObject({ published: true });
    const inspected = await (await invoke()).json<InstitutionWorkspace>();
    expect(inspected.grants.find((g) => g.actor === proctor.learner.id)?.effects).toEqual([
      expect.stringContaining("East"),
    ]);
    expect(inspected.grants.find((g) => g.role === "scorer")?.effects).toEqual([]);
    const subset = await roster(proctor.cookie);
    expect(subset.status).toBe(200);
    const content = await subset.text();
    expect(content).toContain(a.learner.id);
    expect(content).not.toContain(b.learner.id);
    await apply({
      operation: "revoke",
      grant: record.grants.find((g) => g.actor === proctor.learner.id)!.id,
    });
    expect((await roster(proctor.cookie)).status).toBe(403);
    expect((await roster(coordinator.cookie)).status).toBe(200);
  });
  it("ends inherited scoring and advising after transfer, preserving independent grants, seats and annual evidence", async () => {
    const { apply, create, group, period, course, program, admin } = await campusFixture();
    const design = await create("school", "Design");
    const studio = await create(
      "cohort",
      "Studio",
      await create("program", "BDes", design),
      period,
    );
    const [student, staff, reviewer] = await Promise.all([identity(), identity(), identity()]);
    const id = student.learner.id;
    const exam = await setup([id]);
    await apply({ operation: "roster", scope: group, people: [id] });
    await apply({ operation: "map", scope: course, cohorts: [group], sections: [group] });
    await apply({
      operation: "place",
      scope: course,
      assignment: exam.assignmentId,
      expected: "2028-05-07",
    });
    for (const role of ["scorer", "advisor"])
      await apply({ operation: "grant", role, scope: program, actor: staff.learner.id });
    await apply({
      operation: "grant",
      role: "approver",
      scope: program,
      actor: reviewer.learner.id,
    });
    const follow = () => request(exam.path + "/follow-up", { cookie: staff.cookie });
    const queue = async () =>
      (
        await request("/api/advising", {
          cookie: staff.cookie,
          method: "POST",
          body: { action: "queue", program: group },
        })
      ).json();
    expect((await follow()).status).toBe(200);
    expect(await queue()).toMatchObject({ students: [{ id }] });
    const annual = (operation: string, id?: string) =>
      request("/api/instructor/competency-evidence", {
        method: "POST",
        cookie: reviewer.cookie,
        body: { operation, id },
      });
    expect((await request(exam.path + "/results", { cookie: reviewer.cookie })).status).toBe(403);
    expect(await (await annual("annual-catalog")).json()).toMatchObject({
      cohorts: [{ id: group }],
    });
    for (const [packet, unit] of [
      ["eng-packet", group],
      ["des-packet", studio],
    ]) {
      await env.HARBOR_DB.prepare(
        "INSERT INTO competency_packets VALUES (?,'tenant_auth','annual',10,datetime('now'),x'504b')",
      )
        .bind(packet)
        .run();
      await env.HARBOR_DB.prepare("INSERT INTO annual_reviews VALUES (?,?,?,NULL,NULL,'{}')")
        .bind(packet, unit, admin.learner.id)
        .run();
    }
    expect((await annual("annual-download", "des-packet")).status).toBe(404);
    const live = await exam.read(plan(sitting("North", id)));
    expect(live.published).toBe(true);
    const snapshot = () =>
      env.HARBOR_DB.prepare("SELECT published FROM exam_schedules WHERE assignment_id=?")
        .bind(exam.assignmentId)
        .first("published");
    const before = await snapshot();
    await apply({ operation: "roster", scope: studio, from: group, people: [id] });
    expect(await queue()).toMatchObject({ students: [] });
    expect((await follow()).status).toBe(403);
    await apply({
      operation: "edit",
      scope: group,
      name: "Former engineering cohort",
      owner: admin.learner.id,
    });
    expect(await snapshot()).toEqual(before);
    expect(
      new Uint8Array(await (await annual("annual-download", "eng-packet")).arrayBuffer()),
    ).toEqual(new Uint8Array([80, 75]));
    const saved = await apply({
      operation: "grant",
      role: "scorer",
      scope: exam.assignmentId,
      actor: staff.learner.id,
    });
    await apply({
      operation: "revoke",
      grant: saved.grants.find((g) => g.role === "scorer" && g.scope === program)!.id,
    });
    expect((await follow()).status).toBe(200);
  });
  it("uses the real 1.5x accommodation and freezes defaults until the next publication", async () => {
    const { apply, invoke, course, school, group } = await campusFixture();
    const learner = await identity(),
      id = learner.learner.id;
    const exam = await setup([id]);
    await apply({ operation: "roster", scope: group, people: [id] });
    await apply({ operation: "map", scope: course, cohorts: [group], sections: [group] });
    await apply({
      operation: "place",
      scope: course,
      assignment: exam.assignmentId,
      expected: "2028-05-07",
    });
    await env.HARBOR_DB.prepare(
      "INSERT INTO accommodation_profiles(id,tenant_id,name,status,profile_json,created_at,updated_at) VALUES ('extended','tenant_auth','Extended','active',?,datetime('now'),datetime('now'))",
    )
      .bind(JSON.stringify({ additionalTestingTime: { mode: "time-multiplier", multiplier: 1.5 } }))
      .run();
    await env.HARBOR_DB.prepare(
      "INSERT INTO learner_accommodation_assignments VALUES ('extra','tenant_auth',?,'extended','active','manual','2020-01-01T00:00:00Z',NULL,datetime('now'),datetime('now'))",
    )
      .bind(id)
      .run();
    await apply({ operation: "policy", scope: "campus", readiness: "required" });
    await apply({ operation: "policy", scope: school, minutes: "90" });
    const timing = async () =>
      (await invoke({ operation: "timing", assignment: exam.assignmentId })).json<TimingPreview>();
    expect((await timing()).people[0]).toMatchObject({
      effective: 8100,
      source: expect.stringContaining("1.5×"),
    });
    expect(
      (
        await (
          await invoke({ operation: "policy", scope: school, readiness: "optional" })
        ).json<InstitutionPreview>()
      ).errors,
    ).toContain("Campus requires readiness.");
    const published = await exam.read(plan(sitting("East", id)));
    expect(published.published, JSON.stringify(published.issues)).toBe(true);
    expect((await exam.launch(learner.cookie)).status).toBe(403);
    await apply({ operation: "policy", scope: school, minutes: "60" });
    expect(await timing()).toMatchObject({
      republish: true,
      people: [{ effective: 5400, original: 8100 }],
    });
    const command = { operation: "policy", scope: school, minutes: "20" };
    await invoke(command, "invalid", undefined, 409);
    expect((await timing()).people[0].effective).toBe(5400);
  });
  it("counts 200 learners once across 50 shared enrollments, reconciles, transfers and rolls structure forward", async () => {
    const { invoke, preview, apply, create, school, period, group, course } = await campusFixture();
    const other = await create("school", "Design"),
      design = await create("program", "Design program", other);
    const second = await create("cohort", "Studio", design, period);
    const next = await create("period", "2029");
    await env.HARBOR_DB.prepare(
      "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<200) INSERT INTO harbor_learners(id,tenant_id,display_name,created_at,updated_at) SELECT 'student'||i,'tenant_auth','Student '||i,datetime('now'),datetime('now') FROM n",
    ).run();
    const ids = Array.from({ length: 200 }, (_, i) => "student" + (i + 1));
    const command = { operation: "roster", scope: group, people: ids.slice(0, 120) };
    await apply(command);
    expect((await preview(command)).summary).toContain("0 new");
    await apply(command);
    await apply({ operation: "roster", scope: second, people: ids.slice(120) });
    await env.HARBOR_DB.prepare(
      "INSERT INTO sections VALUES ('shared','tenant_auth','csv','stat','Statistics',datetime('now'),datetime('now'))",
    ).run();
    await env.HARBOR_DB.prepare(
      "INSERT INTO section_memberships SELECT id,'shared',id,'learner','active',datetime('now'),datetime('now') FROM harbor_learners WHERE id IN (SELECT value FROM json_each(?))",
    )
      .bind(JSON.stringify([...ids.slice(0, 30), ...ids.slice(120, 140)]))
      .run();
    const mapping = {
      operation: "map",
      scope: course,
      cohorts: [group, second],
      sections: ["shared"],
    };
    expect((await preview(mapping)).summary).toContain("200 distinct students · 50 enrolled");
    await apply(mapping);
    const external = await apply({
      operation: "create",
      kind: "cohort",
      section: "shared",
      parent: design,
      period,
    });
    expect(external.units.find((u) => u.id === "shared")).toMatchObject({ name: "Statistics" });
    await invoke(
      { operation: "roster", scope: "shared", people: [ids[0]] },
      undefined,
      undefined,
      400,
    );
    const manager = await identity();
    await apply({ operation: "grant", role: "manager", scope: school, actor: manager.learner.id });
    const slice = await (
      await invoke(undefined, undefined, manager.cookie)
    ).json<InstitutionWorkspace>();
    expect(slice.people.filter((p) => p.id.startsWith("student"))).toHaveLength(120);
    expect(slice.members.filter((m) => m.section === "shared")).toHaveLength(30);
    expect(slice.people.some((p) => p.id === ids[120])).toBe(false);
    const move = await apply({ operation: "roster", scope: second, from: group, people: [ids[0]] });
    expect(
      move.members
        .filter((m) => m.learner === ids[0])
        .map((m) => m.section)
        .sort(),
    ).toEqual([second, "shared"].sort());
    const roll = {
      operation: "rollover",
      scope: period,
      period: next,
      units: [course, group, second],
    };
    const temp = await identity();
    await apply({ operation: "grant", role: "advisor", scope: group, actor: temp.learner.id });
    await env.HARBOR_DB.prepare(
      "UPDATE institution_grants SET expires='2001-01-01T00:00:00Z' WHERE actor=?",
    )
      .bind(temp.learner.id)
      .run();
    await apply({ operation: "edit", scope: course, name: "STAT", owner: "" });
    const missing = await preview(roll);
    expect(missing.errors).toContain("Assign an owner · STAT");
    expect(missing.warnings.join(" ")).toContain("expired");
    await invoke(roll, missing.token, undefined, 409);
    await apply({ operation: "edit", scope: course, name: "STAT", owner: ids[0] });
    const initial = await preview(roll);
    expect(initial.errors).toEqual([]);
    expect(
      (await (await invoke()).json<InstitutionWorkspace>()).units.filter((u) => u.period === next),
    ).toHaveLength(0);
    const result = await apply(roll);
    const copied = result.units.filter((u) => u.period === next);
    expect(copied).toHaveLength(3);
    expect(result.members.some((m) => copied.some((u) => u.id === m.section))).toBe(false);
    expect((await preview(roll)).errors).toHaveLength(3);
    await create("course", "STAT", other, next);
    expect(result.units.find((u) => u.id === course)?.parent).toBe(school);
  });
  it("restricts rooms and sensitive data on the actual roster, assignment and attempt APIs", async () => {
    const a = await identity(),
      b = await identity(),
      invigilator = await identity(),
      other = await identity();
    const exam = await setup([a.learner.id, b.learner.id]);
    for (const who of [invigilator, other])
      await grant(who.learner.id, "invigilator", exam.assignmentId);
    const east = sitting("East", a.learner.id),
      west = sitting("West", b.learner.id);
    east.supervisors = [invigilator.learner.id];
    const view = await exam.read(plan(east, west));
    expect(view.published, JSON.stringify(view.issues)).toBe(true);
    const own = { cookie: invigilator.cookie };
    expect((await request(exam.path + "/roster", { cookie: other.cookie })).status).toBe(403);
    for (const path of [
      "/schedule",
      "/results",
      "/exam-review",
      "/learners/" + a.learner.id + "/override",
    ])
      expect((await request(exam.path + path, own)).status).toBe(403);
    const roster = await request(exam.path + "/roster", own);
    expect(await roster.clone().text()).not.toContain(b.learner.id);
    expect(await roster.json()).toMatchObject({
      rows: [
        {
          learner: { id: a.learner.id },
          sittingName: "East",
          activeOverride: null,
          latestScore: null,
        },
      ],
      assignment: { targets: [] },
    });
    expect(await (await request(exam.path, own)).text()).not.toContain(b.learner.id);
    expect((await exam.launch(b.cookie)).status).toBe(201);
    const row = await env.HARBOR_DB.prepare("SELECT id FROM attempt_entries WHERE assignment_id=?")
      .bind(exam.assignmentId)
      .first<{ id: string }>();
    expect(
      (
        await request("/api/instructor/attempts/" + row!.id + "/actions", {
          ...own,
          method: "POST",
          body: { type: "extend-time", minutes: 1 },
        })
      ).status,
    ).toBe(403);
    const student = await request("/api/student/assignments", { cookie: a.cookie });
    const body = await student.text();
    expect(body).toContain("Enter East");
    expect(body).not.toContain("Enter West");
    expect(body).not.toContain(invigilator.learner.id);
  });
  it("rejects early or late launches and preserves the pinned attempt when another room moves", async () => {
    const a = await identity(),
      b = await identity();
    const exam = await setup([a.learner.id, b.learner.id]);
    const east = sitting("East", a.learner.id),
      west = sitting("West", b.learner.id);
    const late = { ...east, opens: wall(-60), close: wall(10), lastStart: wall(5) };
    const early = { ...west, opens: wall(10) };
    expect((await exam.read(plan(late, early))).published).toBe(true);
    for (const who of [a, b]) expect((await exam.launch(who.cookie)).status).toBe(403);
    expect(
      await env.HARBOR_DB.prepare("SELECT COUNT(*) AS n FROM attempt_entries WHERE assignment_id=?")
        .bind(exam.assignmentId)
        .first("n"),
    ).toBe(0);
    await exam.read(plan(east, west));
    expect((await exam.launch(a.cookie)).status).toBe(201);
    const evidence = () =>
      env.HARBOR_DB.prepare(
        "SELECT id,assessment_version_id,assignment_policy_snapshot FROM attempt_entries WHERE assignment_id=?",
      )
        .bind(exam.assignmentId)
        .all();
    const before = await evidence();
    const moved = await exam.read(plan(east, { ...west, instructions: "West annex" }));
    expect(moved.changes[0].affected).toEqual([b.learner.id]);
    const denied = await exam.read(plan({ ...east, name: "Different room" }, west));
    expect(denied.issues.some((i) => !i.warning && i.learner === a.learner.id)).toBe(true);
    expect(denied.changes).toEqual(moved.changes);
    expect((await evidence()).results).toEqual(before.results);
    expect((await exam.read()).people.find((p) => p.id === b.learner.id)?.seat?.instructions).toBe(
      "West annex",
    );
  });
  it("finds a conflicting exam for the same student and leaves the published schedule intact", async () => {
    const learner = await identity(),
      id = learner.learner.id;
    const first = await setup([id]),
      second = await setup([id]);
    const current = plan(sitting("First", id));
    expect((await first.read(current)).published).toBe(true);
    const conflict = await second.read(plan(sitting("Second", id)));
    expect(conflict.published).toBe(false);
    expect(conflict.issues).toContainEqual(
      expect.objectContaining({ learner: id, message: expect.stringMatching(/Conflicts/) }),
    );
    const changed = await first.read(plan({ ...sitting("New", id), supervisors: ["unassigned"] }));
    expect(changed.issues).toContainEqual(
      expect.objectContaining({ message: expect.stringMatching(/supervisors/) }),
    );
    expect((await first.read()).plan).toEqual(current);
  });
  it("attributes a completed makeup to one absence and prevents a second grade source", async () => {
    const student = await identity(),
      id = student.learner.id;
    const original = await setup([id]),
      makeup = await setup([id]),
      extra = await setup([id]);
    const past = { ...sitting("Main", id), opens: wall(-240), lastStart: wall(-220) };
    expect((await original.read(plan(past))).published).toBe(true);
    const next = plan(sitting("Makeup", id));
    next.originalId = original.assignmentId;
    expect((await makeup.read(next)).published).toBe(false);
    next.gradePolicy = "absence-only";
    expect((await makeup.read(next)).published).toBe(true);
    expect(await makeupFor(env.HARBOR_DB, original.assignmentId, id)).toBe(makeup.assignmentId);
    expect((await makeup.launch(student.cookie)).status).toBe(201);
    const attemptId = await env.HARBOR_DB.prepare(
      "SELECT id FROM attempt_entries WHERE assignment_id=?",
    )
      .bind(makeup.assignmentId)
      .first<string>("id");
    await seedAuthoritativeResult({
      attemptId: attemptId!,
      assessmentVersionId: makeup.assessmentVersionId,
      assignmentId: makeup.assignmentId,
      totalScore: 8,
      maxScore: 10,
      submittedAt: new Date().toISOString(),
    });
    await env.HARBOR_DB.prepare(
      "INSERT INTO lti_outcome_deliveries(id,attempt_id,attempt_result_id,result_finalization_id,status,created_at,updated_at) SELECT ?,attempt_id,id,result_finalization_id,'complete',created_at,updated_at FROM attempt_results WHERE attempt_id=?",
    )
      .bind(crypto.randomUUID(), attemptId)
      .run();
    expect((await original.read()).people).toMatchObject([
      {
        id,
        makeup: makeup.assignmentId,
        attendance: "Absent · Makeup Submitted · complete · LMS complete",
      },
    ]);
    expect((await extra.read(next)).published).toBe(false);
    expect((await original.launch(student.cookie)).status).toBe(403);
  });
  async function readiness() {
    const learner = await identity(),
      id = learner.learner.id;
    const exam = await setup([id]);
    const device = crypto.randomUUID();
    const path = "/api/student/assignments/" + exam.assignmentId + "/readiness";
    const staff = exam.path + "/readiness";
    const check = (action: string, body: Record<string, unknown> = {}, headers?: HeadersInit) =>
      request(path, {
        method: "POST",
        cookie: learner.cookie,
        body: { device, action, ...body },
        headers,
      });
    const inspect = async () => (await check("inspect")).json<StudentCheck>();
    const report = async () => {
      const res = await request(staff, { cookie: exam.manager.cookie });
      expect(res.status, await res.clone().text()).toBe(200);
      return (await res.json<{ rows: CheckRow[] }>()).rows;
    };
    return { exam, id, check, report, inspect, path, staff, learner };
  }
  it("routes blocked tools to exam managers without disclosing access needs to a room supervisor", async () => {
    const { exam, check, report, staff, id } = await readiness();
    const supervisor = await identity();
    await grant(supervisor.learner.id, "invigilator", exam.assignmentId);
    const east = sitting("East", id);
    east.supervisors = [supervisor.learner.id];
    await exam.read(plan(east));
    await env.HARBOR_DB.prepare(
      "UPDATE assignments SET policy_snapshot_json=json_patch(policy_snapshot_json,?) WHERE id=?",
    )
      .bind(
        JSON.stringify({
          secureBrowserRequired: true,
          secureBrowserProviderHint: "safe-exam-browser",
          safeExamBrowser: { verificationMode: "config-key", configKeyHash: "b".repeat(64) },
        }),
        exam.assignmentId,
      )
      .run();
    const student = await check("fail", { issue: "access", diagnosis: "Private condition" });
    expect(await student.json()).toMatchObject({
      issue: "access",
      help: true,
      status: "Needs attention",
    });
    const records = await report();
    expect(records[0].accessReview).toContain("Approved tool blocked");
    expect(JSON.stringify(records)).not.toContain("Private condition");
    const limited = await request(staff, { cookie: supervisor.cookie });
    expect(limited.status).toBe(200);
    expect(await limited.text()).not.toMatch(
      /accessReview|approved tool|Private condition|"access"/i,
    );
    const { configuration, requirements } = await (await check("inspect")).json<StudentCheck>();
    expect(requirements.secure).toBe(true);
    expect(
      (
        await request(staff, {
          method: "POST",
          cookie: exam.manager.cookie,
          body: { learnerId: id, reason: "Approved workstation" },
        })
      ).status,
    ).toBe(200);
    expect((await check("practice", { configuration })).status).toBe(403);
    expect((await (await check("inspect")).json<StudentCheck>()).requirements.secure).toBe(true);
  });
  it("keeps evaluator evidence private and requires targeted manual retests even after a dependency rollback", async () => {
    const { admin } = await campusFixture();
    const other = await identity();
    const call = (body: Record<string, unknown>, cookie = admin.cookie) =>
      request("/api/accessibility", { method: "POST", body, cookie });
    expect((await call({ operation: "view" }, other.cookie)).status).toBe(403);
    const record = {
      operation: "review",
      date: "2025-01-01",
      os: "Windows",
      browser: "Edge",
      technology: "Narrator",
      interaction: "Match",
      accommodation: "Extra time",
      security: "Secure",
      task: "Save and resume",
      owner: "QA",
      build: "A",
      status: "Blocked",
      dependencies: "player=1, secure=1",
      limitation: "Focus lost",
      remediation: "Restore focus",
      evidence: "private recording",
    };
    expect((await call(record)).status).toBe(400);
    const review = async (body: Record<string, unknown>) => {
      const r = await call(body);
      expect(r.status, await r.clone().text()).toBe(200);
      return r.json<AccessMatrix>();
    };
    const first = await review({ ...record, manual: "yes" });
    const scenario = first.rows[0].scenario;
    await review({
      ...record,
      status: "Untested",
      dependencies: "player=1",
      security: "Standard",
      task: "Review",
      limitation: "",
      remediation: "",
    });
    for (const version of ["2", "1"]) {
      const data = await review({ operation: "dependency", dependencies: "secure=" + version });
      expect(data.rows.map((r) => r.changed)).toEqual([["secure=1"], []]);
      const exported = accessStatement(data);
      expect(exported.map((r) => r.status)).toEqual(["Retest required", "Untested"]);
      expect(JSON.stringify(exported)).not.toContain("private recording");
    }
    const pass = {
      ...record,
      status: "Tested",
      scenario,
      manual: "yes",
      independent: "yes",
      date: "2025-01-02",
      limitation: "",
    };
    expect((await call({ ...pass, dependencies: "player=1" })).status).toBe(400);
    const retested = await review(pass);
    expect(retested.rows[0]).toMatchObject({ status: "Tested", independent: true, changed: [] });
    expect(retested.history[0].status).toBe("Blocked");
  });
  it("scopes readiness and assistance to assigned supervisors and keeps alternatives separate", async () => {
    const { exam, id, check, staff, report, path } = await readiness();
    const supervisor = await identity(),
      other = await identity();
    for (const person of [supervisor, other])
      await grant(person.learner.id, "invigilator", exam.assignmentId);
    const east = sitting("East", id);
    east.supervisors = [supervisor.learner.id];
    expect((await exam.read(plan(east))).published).toBe(true);
    expect((await request(staff, { cookie: other.cookie })).status).toBe(403);
    expect(
      (
        await request(path, {
          method: "POST",
          cookie: other.cookie,
          body: { action: "inspect", device: crypto.randomUUID() },
        })
      ).status,
    ).toBe(403);
    for (const issue of ["storage", "unsupported", "audio"]) {
      const res = await check("fail", { issue });
      expect(await res.json()).toMatchObject({
        issue,
        status: "Needs attention",
        reference: expect.stringMatching(/^RC-[0-9A-F-]{12}$/),
      });
      expect(filterChecks(await report(), "East", "Needs attention", issue, false)).toHaveLength(1);
    }
    await check("help");
    expect(filterChecks(await report(), "East", "", "audio", true)).toHaveLength(1);
    const arrange = (cookie: string, reason: string) =>
      request(staff, { method: "POST", cookie, body: { learnerId: id, reason } });
    expect((await arrange(supervisor.cookie, "loaner")).status).toBe(403);
    expect((await arrange(exam.manager.cookie, " ")).status).toBe(400);
    expect((await arrange(exam.manager.cookie, "loaner 23")).status).toBe(200);
    expect(await report()).toMatchObject([{ status: "Alternative", alternative: "loaner 23" }]);
    const limited = await request(staff, { cookie: supervisor.cookie });
    expect(await limited.clone().text()).not.toContain("loaner 23");
    expect(await limited.json()).toMatchObject({
      canArrange: false,
      rows: [{ status: "Alternative", alternative: null }],
    });
  });
  it("readiness requires actual browser verification, and setup changes invalidate prior checks", async () => {
    const { exam, check, inspect, path, report } = await readiness();
    const key = "b".repeat(64);
    const setKey = async (hash: string) =>
      env.HARBOR_DB.prepare(
        "UPDATE assignments SET policy_snapshot_json=json_patch(policy_snapshot_json,?) WHERE id=?",
      )
        .bind(
          JSON.stringify({
            secureBrowserRequired: true,
            secureBrowserProviderHint: "safe-exam-browser",
            safeExamBrowser: { verificationMode: "config-key", configKeyHash: hash },
          }),
          exam.assignmentId,
        )
        .run();
    await setKey(key);
    const { configuration } = await inspect();
    const headers = { "user-agent": "SafeExamBrowser/3.6 SEB/3.6" };
    expect((await check("practice", { configuration }, headers)).status).toBe(403);
    expect(await inspect()).toMatchObject({ issue: "secure" });
    const proof = await createSafeExamBrowserConfigKeyRequestHash({
      requestUrl: origin + path,
      configKeyHash: key,
    });
    const approved = await check(
      "practice",
      { configuration },
      { ...headers, [SAFE_EXAM_BROWSER_CONFIG_KEY_HASH_HEADER]: proof },
    );
    expect(approved.status, await approved.clone().text()).toBe(201);
    await env.HARBOR_DB.prepare(
      "UPDATE readiness_checks SET receipt='prior-confirmation' WHERE assignment_id=?",
    )
      .bind(exam.assignmentId)
      .run();
    expect((await inspect()).status).toBe("Ready");
    expect(
      (await (await check("inspect", { device: crypto.randomUUID() })).json<StudentCheck>()).issue,
    ).toBe("device");
    await setKey("c".repeat(64));
    expect(await report()).toMatchObject([{ issue: "configuration", status: "Needs attention" }]);
    expect((await check("practice", { configuration })).status).toBe(409);
  });
  it("readiness moves from 232 to 233 of 240 only on receipt and does not create graded evidence", async () => {
    const { exam, id, check, inspect, report, learner } = await readiness();
    const db = env.HARBOR_DB;
    const room = { ...sitting("Lab", id), capacity: 240, opens: wall(60), lastStart: wall(120) };
    await db
      .prepare(`WITH RECURSIVE series(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM series WHERE i<239)
 INSERT INTO harbor_learners(id,tenant_id,display_name,created_at,updated_at) SELECT 'peer'||i,'tenant_auth','Peer '||i,datetime('now'),datetime('now') FROM series`)
      .run();
    await db
      .prepare(
        "INSERT INTO assignment_learner_targets(id,assignment_id,learner_id,created_at) SELECT 'target'||id,?,id,datetime('now') FROM harbor_learners WHERE id LIKE 'peer%'",
      )
      .bind(exam.assignmentId)
      .run();
    room.learners.push(...Array.from({ length: 239 }, (_, i) => "peer" + (i + 1)));
    const published = await exam.read(plan(room));
    expect(published.published, JSON.stringify(published.issues)).toBe(true);
    expect((await exam.launch(learner.cookie)).status).toBe(403);
    await check("fail", { issue: "secure" });
    await db
      .prepare(`INSERT INTO readiness_checks(assignment_id,learner_id,configuration,device,reference,checked_at,issue,receipt)
 SELECT r.assignment_id,p.id,r.configuration,'other',p.id,r.checked_at,CASE WHEN CAST(substr(p.id,5) AS INT)>234 THEN 'audio' WHEN CAST(substr(p.id,5) AS INT)>232 THEN 'secure' END,CASE WHEN CAST(substr(p.id,5) AS INT)<=232 THEN 'receipt-'||p.id END FROM readiness_checks r JOIN harbor_learners p ON p.id LIKE 'peer%' WHERE r.assignment_id=? AND CAST(substr(p.id,5) AS INT)<=236`)
      .bind(exam.assignmentId)
      .run();
    const before = await report();
    expect(before).toHaveLength(240);
    expect(filterChecks(before, "Lab", "Ready", "", false)).toHaveLength(232);
    expect(filterChecks(before, "Lab", "", "secure", false)).toHaveLength(3);
    const { configuration } = await inspect();
    const launch = await check("practice", { configuration });
    expect(launch.status, await launch.clone().text()).toBe(201);
    const { bootstrapToken } = await launch.json<BootstrapEnvelope>();
    const clientSessionId = "practice-test";
    const bootstrap = await request("/api/bootstrap", {
      method: "POST",
      body: { bootstrapToken, clientSessionId },
    });
    expect(bootstrap.status, await bootstrap.clone().text()).toBe(200);
    const boot = await bootstrap.json<BootstrapPayload>();
    expect(JSON.stringify(boot)).not.toContain(exam.assessmentVersionId);
    expect(JSON.stringify(boot)).not.toContain("stimulus.svg");
    const attemptId = boot.attemptId;
    const send = async (sequenceNumber: number, type: string, payload: unknown) => {
      const ctx = createExecutionContext();
      const event = {
        attemptId,
        type,
        payload,
        clientSessionId,
        clientTimestamp: new Date().toISOString(),
        eventId: "evt_" + sequenceNumber,
        idempotencyKey: "key_" + sequenceNumber,
        sequenceNumber,
        itemRef: boot.session.currentItemRef,
      };
      const res = await runtimeWorker.fetch(
        new Request(origin + "/api/attempts/" + attemptId + "/events", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(event),
        }),
        runtimeEnv,
        ctx,
      );
      expect(await res.json()).toMatchObject({ outcome: "accepted" });
      await waitOnExecutionContext(ctx);
    };
    await send(1, "response.changed", {
      responseKey: "RESPONSE",
      responseState: { itemState: { responseVariables: [{ identifier: "RESPONSE", value: "A" }] } },
    });
    expect(await inspect()).toMatchObject({ status: "In progress", issue: "submission" });
    expect((await check("pass", { receipt: "forged" })).status).toBe(400);
    await send(2, "submit.requested", { requestedAt: new Date().toISOString() });
    expect((await inspect()).status).toBe("Ready");
    expect((await exam.read(plan({ ...room, name: "Hall" }))).published).toBe(true);
    const ready = filterChecks(await report(), "Hall", "Ready", "", false);
    expect(ready).toHaveLength(233);
    const csv = readinessCsv(ready);
    expect(csv.split("\r\n")).toHaveLength(234);
    expect(csv).toContain(id);
    expect(csv).not.toContain(bootstrapToken);
    expect(
      await db
        .prepare("SELECT count(*) n FROM attempt_entries WHERE assignment_id=?")
        .bind(exam.assignmentId)
        .first("n"),
    ).toBe(0);
    for (const table of ["attempt_results", "attempt_evidence_events", "result_finalizations"]) {
      expect(
        await db
          .prepare("SELECT count(*) n FROM " + table + " WHERE attempt_id=?")
          .bind(attemptId)
          .first("n"),
      ).toBe(0);
    }
  });

  it("readiness issues a practice-only SEB configuration before opening and rejects its token at graded launch", async () => {
    const { exam, check, id, path } = await readiness();
    const room = { ...sitting("Lab", id), opens: wall(90), lastStart: wall(120) };
    expect((await exam.read(plan(room))).published).toBe(true);
    await env.HARBOR_DB.prepare(
      "UPDATE assignments SET policy_snapshot_json=json_patch(policy_snapshot_json,?) WHERE id=?",
    )
      .bind(
        JSON.stringify({
          secureBrowserRequired: true,
          secureBrowserProviderHint: "safe-exam-browser",
          safeExamBrowser: { verificationMode: "config-key", generatedConfig: { enabled: true } },
        }),
        exam.assignmentId,
      )
      .run();
    const config = await check("secure");
    expect(config.status, await config.clone().text()).toBe(201);
    const { startUrl, quitUrl, configDownloadUrl } = await config.json<{
      startUrl: string;
      quitUrl: string;
      configDownloadUrl: string;
    }>();
    const download = new URL(configDownloadUrl);
    expect((await request(download.pathname + download.search)).status).toBe(200);
    const url = new URL(startUrl);
    expect(url.searchParams.get("practice")).toBe("1");
    const token = url.searchParams.get("sebLaunchToken");
    const configKeyHash = await computeSafeExamBrowserConfigKeyHash(
      buildGeneratedSafeExamBrowserSettings({ urls: { startUrl, quitUrl } }),
    );
    const proof = await createSafeExamBrowserConfigKeyRequestHash({
      requestUrl: startUrl,
      configKeyHash,
    });
    const headers = {
      [HARBOR_SAFE_EXAM_BROWSER_JS_CONFIG_KEY_HASH_HEADER]: proof,
      [HARBOR_SAFE_EXAM_BROWSER_JS_PROOF_URL_HEADER]: startUrl,
      "x-harbor-secure-browser-provider": "safe-exam-browser",
    };
    const secure = (endpoint: string, body: unknown) =>
      request(endpoint, { method: "POST", body, headers });
    expect(
      (
        await secure("/api/launch/student", {
          assignmentId: exam.assignmentId,
          safeExamBrowserLaunchToken: token,
        })
      ).status,
    ).toBe(401);
    const launched = await secure(path, { action: "practice", token });
    expect(launched.status, await launched.clone().text()).toBe(201);
    const { bootstrapToken } = await launched.json<BootstrapEnvelope>();
    const boot = await secure("/api/bootstrap", {
      bootstrapToken,
      clientSessionId: "seb-practice",
    });
    expect(boot.status, await boot.clone().text()).toBe(200);
    expect((await boot.json<BootstrapPayload>()).attemptId).toMatch(/^practice_/);
  });
  function monitor(exam: Awaited<ReturnType<typeof setup>>, cookie = exam.manager.cookie) {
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
  async function startStudent(exam: Awaited<ReturnType<typeof setup>>, cookie: string) {
    const launch = await exam.launch(cookie);
    expect(launch.status, await launch.clone().text()).toBe(201);
    const { bootstrapToken } = await launch.json<BootstrapEnvelope>();
    const boot = await request("/api/bootstrap", {
      method: "POST",
      cookie,
      body: { bootstrapToken, clientSessionId: "monitor-client" },
    });
    return boot.json<BootstrapPayload>();
  }
  function event(boot: BootstrapPayload, sequenceNumber: number, type: string, payload: unknown) {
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
  function answers(boot: BootstrapPayload) {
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
  async function verifyGrade(submit: Response, runtime: Env) {
    const receipt = await submit.json<CommitAttemptEventReceipt>();
    expect(receipt).toMatchObject({ outcome: "accepted", attemptStatus: "submitted" });
    const body = buildSubmitFinalizationEnvelope({ receipt, eventType: "submit.requested" });
    await consumeSubmitFinalizationBatch(
      createMessageBatch(SUBMIT_FINALIZATION_QUEUE_NAME, [
        { id: receipt.receiptId, timestamp: new Date(), attempts: 1, body },
      ]),
      runtime,
    );
    const grade = await env.HARBOR_DB.prepare(
      "SELECT total_score,max_score,status FROM attempt_results WHERE attempt_id=?",
    )
      .bind(receipt.attemptId)
      .first();
    expect(grade).toEqual({ total_score: 1, max_score: 1, status: "complete" });
  }
  it("integrity referrals are write-only for supervisors and conflicts follow the case", async () => {
    const learner = await identity(),
      supervisor = await identity(),
      admin = await identity();
    const exam = await setup([learner.learner.id]);
    await grant(admin.learner.id, "tenant-administrator");
    await grant(supervisor.learner.id, "invigilator", exam.assignmentId);
    const watch = monitor(exam, supervisor.cookie),
      path = exam.path + "/integrity";
    const post = (body: object, cookie = admin.cookie) =>
      request(path, { method: "POST", body, cookie });
    expect((await post({ action: "retention", days: 30 }, exam.manager.cookie)).status).toBe(403);
    expect((await post({ action: "retention", days: 30 })).status).toBe(200);
    await watch.read({
      kind: "open",
      learner: learner.learner.id,
      category: "Connection",
      notes: "Room offline",
    });
    const incident = (await watch.status()).incidents[0];
    const referral = { kind: "refer", id: incident.id, reason: "Check receipt times" };
    expect((await watch.call({ ...referral, id: "other-room" })).status).toBe(403);
    expect(await watch.read(referral)).toEqual({ referred: true });
    const desk = await (
      await request(path, { cookie: admin.cookie })
    ).json<import("@harbor/attempt-protocol").IntegrityDesk>();
    const record = desk.cases[0];
    expect(record).toMatchObject({ reference: incident.id, stage: "Intake" });
    const owner = record.owner === admin.learner.id ? admin : exam.manager;
    const next = owner === admin ? exam.manager : admin;
    const move = {
      caseId: record.id,
      reason: "Examiner for this course",
      owner: next.learner.id,
      action: "conflict",
    };
    expect((await post(move, owner.cookie)).status).toBe(200);
    expect((await post({ ...move, action: "triage" }, owner.cookie)).status).toBe(403);
    expect(
      (await post({ ...move, action: "reassign", owner: owner.learner.id }, next.cookie)).status,
    ).toBe(400);
    await env.HARBOR_DB.prepare(
      "UPDATE staff_grants SET revoked_at=datetime('now') WHERE learner_id=?",
    )
      .bind(next.learner.id)
      .run();
    expect((await request(path + "?case=" + record.id, { cookie: next.cookie })).status).toBe(403);
  });
  it("integrity review preserves results, restricts disclosure and freezes both independent decisions", async () => {
    const db = env.HARBOR_DB;
    const a = await identity(),
      b = await identity(),
      admin = await identity(),
      other = await identity(),
      supervisor = await identity(),
      scorer = await identity(),
      expired = await identity(),
      outsider = await identity("tenant_other");
    const exam = await setup([a.learner.id, b.learner.id], scoredQuestion);
    const id = exam.assignmentId,
      path = exam.path + "/integrity";
    await grant(admin.learner.id, "tenant-administrator");
    await grant(other.learner.id, "assessment-manager");
    await grant(supervisor.learner.id, "invigilator", id);
    await grant(scorer.learner.id, "scorer", id);
    await grant(outsider.learner.id, "tenant-administrator", null, "tenant_other");
    const old = await grant(expired.learner.id, "assessment-manager");
    await db.prepare("UPDATE staff_grants SET expires_at='2020-01-01' WHERE id=?").bind(old).run();
    const first = await startStudent(exam, a.cookie),
      second = await startStudent(exam, b.cookie);
    for (const boot of [first, second])
      await verifyGrade(await event(boot, 1, "submit.requested", answers(boot)), runtimeEnv);
    const state = async () =>
      Promise.all(
        [
          "attempt_results",
          "attempt_result_items",
          "follow_up_events",
          "advising_events",
          "lti_outcome_deliveries",
          "standard_decisions",
        ].map(async (table) => (await db.prepare("SELECT * FROM " + table).all()).results),
      );
    const initial = await state();
    await db
      .prepare(`INSERT INTO attempt_evidence_events(id,attempt_id,assessment_version_id,assignment_id,event_type,evidence_kind,client_timestamp,server_timestamp,outcome,flags_json,created_at)
    SELECT 'queued',id,assessment_version_id,assignment_id,'response.changed','client','2026-11-01T09:20:00Z','2026-11-01T10:00:00Z','accepted','{"syncSignals":["queued_locally","replayed"]}',created_at FROM attempt_entries WHERE id=?`)
      .bind(first.attemptId)
      .run();
    await db
      .prepare(
        `INSERT INTO proctor_sessions(id,tenant,assignment,learner,room,binding,attempt,state,checked,incident,disposition,warnings) VALUES('provider-session','tenant_auth',?,?,'Hall','private-binding',?,'Finished',datetime('now'),'warning','Cleared',1)`,
      )
      .bind(id, a.learner.id, first.attemptId)
      .run();
    for (const action of ["Pause", "Resume", "Transfer", "Extend", "Announce"])
      await db
        .prepare(
          `INSERT INTO exam_interventions(id,assignment_id,learner_id,attempt_id,actor,at,action,reason,deadline,outcome) VALUES(?,?,?,?,?,datetime('now'),?,'private medical information','2028-05-01T12:30:00Z','Applied')`,
        )
        .bind(crypto.randomUUID(), id, a.learner.id, first.attemptId, admin.learner.id, action)
        .run();
    let caseId = "";
    const call = (body: Record<string, unknown>, cookie = exam.manager.cookie) =>
      request(path, {
        cookie,
        method: "POST",
        body: { caseId, reason: "Private working notes", ...body },
      });
    async function run(
      action: string,
      fields: Record<string, unknown> = {},
      cookie = exam.manager.cookie,
    ) {
      const response = await call({ action, ...fields }, cookie);
      expect(response.status, await response.clone().text()).toBe(200);
      return response.json<import("@harbor/attempt-protocol").IntegrityDesk>();
    }
    await run("retention", { days: 90 }, admin.cookie);
    const scope = { source: "Submission", first: first.attemptId, second: second.attemptId };
    expect(
      (await call({ action: "open", ...scope, reason: "https://provider.example/secret" })).status,
    ).toBe(400);
    const preview = await run("preview", scope);
    expect(preview.cases).toEqual([]);
    expect(preview.preview?.comparison).toMatchObject({ answered: 1, correct: 1 });
    const intake = await run("open", scope);
    caseId = intake.detail!.record.id;
    expect(intake.detail!.current.comparison).toMatchObject({ answered: 1, correct: 1 });
    expect(JSON.stringify(intake)).not.toContain("private medical");
    expect(intake.detail!.current.timeline).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ at: "2026-11-01T09:20:00Z", received: "2026-11-01T10:00:00Z" }),
        expect.objectContaining({
          at: "2026-11-01T10:00:00Z",
          event: expect.stringMatching(/^Queued work replayed/),
        }),
      ]),
    );
    for (const action of ["Pause", "Resume", "Transfer", "Extend", "Announce"])
      expect(intake.detail!.current.timeline.some((t) => t.event.startsWith(action))).toBe(true);
    for (const person of [a, supervisor, scorer, expired, outsider]) {
      const status = person === outsider ? 404 : 403;
      expect((await request(path + "?case=" + caseId, { cookie: person.cookie })).status).toBe(
        status,
      );
      expect((await call({ action: "download" }, person.cookie)).status).toBe(status);
    }
    const decide = { checked: "yes", disposition: "No concern" };
    expect((await call({ action: "decide", ...decide })).status).toBe(409);
    await run("triage");
    await run("review");
    const closed = await run("decide", decide);
    const original = closed.detail!.history.at(-1)!;
    const future = await setup([], scoredQuestion);
    await db
      .prepare("UPDATE assignments SET created_at='2099-01-01' WHERE id=?")
      .bind(future.assignmentId)
      .run();
    const refreshed = await (
      await request(path + "?case=" + caseId, { cookie: admin.cookie })
    ).json<import("@harbor/attempt-protocol").IntegrityDesk>();
    expect(refreshed.detail?.changes).toEqual([]);
    expect(
      refreshed.detail?.current.exposure.some((e) => e.form.includes(future.assignmentId)),
    ).toBe(false);
    expect(refreshed.detail?.current.exposure.some((e) => e.form.includes(id))).toBe(true);
    expect(original.snapshot?.provider[0]).toContain("Cleared");
    expect((await call({ action: "download" })).status).toBe(409);
    await run("approve", { checked: "yes" });
    const shared = await (await call({ action: "download" })).text();
    expect(shared).toContain("No concern");
    for (const text of [
      "Private",
      first.attemptId,
      b.learner.id,
      "RESPONSE",
      "provider",
      "Cleared",
      exam.manager.learner.id,
    ])
      expect(shared).not.toContain(text);
    await db
      .prepare(
        "UPDATE proctor_sessions SET disposition='Referred',warnings=2 WHERE id='provider-session'",
      )
      .run();
    expect((await call({ action: "download" })).status).toBe(409);
    expect((await call({ action: "appeal", owner: exam.manager.learner.id })).status).toBe(400);
    const appeal = await run("appeal", { owner: other.learner.id });
    expect(appeal.detail!.changes).toEqual(["provider"]);
    expect((await call({ action: "decide", ...decide })).status).toBe(403);
    const final = await run(
      "decide",
      { checked: "yes", disposition: "Insufficient evidence" },
      other.cookie,
    );
    expect(final.detail!.history.filter((e) => e.snapshot)[0]).toEqual(original);
    expect(final.detail!.history.at(-1)?.snapshot?.provider[0]).toContain("Referred");
    expect(final.detail!.access.some((e) => e.operation.includes("Downloaded"))).toBe(true);
    expect(await state()).toEqual(initial);
    await db
      .prepare(`INSERT INTO score_amendments(id,assignment_id,assessment_version_id,item_id,action,reason,status,created_by_role,created_by_id,created_at,updated_at)
    SELECT 'amend',assignment_id,assessment_version_id,current_item_id,'exclude-from-score','Invalid question','active','scorer',?,datetime('now'),datetime('now') FROM attempt_entries WHERE id=?`)
      .bind(scorer.learner.id, first.attemptId)
      .run();
    const detail = async () =>
      (
        await (
          await request(path + "?case=" + caseId, { cookie: admin.cookie })
        ).json<import("@harbor/attempt-protocol").IntegrityDesk>()
      ).detail!;
    const changed = await detail();
    expect(changed.current.comparison?.excluded).toBe(1);
    expect(changed.changes).toContain("corrections");
    expect(changed.record.stage).toBe("Closed");
    expect(changed.history.find((e) => e.id === original.id)).toEqual(original);
    await db.prepare("UPDATE score_amendments SET status='reversed' WHERE id='amend'").run();
    expect((await detail()).current.comparison?.answered).toBe(1);
    await db
      .prepare(
        "UPDATE score_amendments SET status='active',action='set-correct-response' WHERE id='amend'",
      )
      .run();
    expect((await detail()).current.comparison?.lines[0].outcome).toBe("Changed key");
    await db
      .prepare("UPDATE integrity_cases SET expires='2020-01-01' WHERE id=?")
      .bind(caseId)
      .run();
    expect((await call({ action: "download" })).status).toBe(404);
    expect(
      await db.prepare("SELECT id FROM integrity_history WHERE case_id=?").bind(caseId).first(),
    ).toBeNull();
  });
  async function pilot() {
    const a = await identity(),
      b = await identity(),
      supervisor = await identity();
    const exam = await setup([a.learner.id, b.learner.id], scoredQuestion);
    await grant(supervisor.learner.id, "invigilator", exam.assignmentId);
    const host = "https://proctor.example";
    const config = {
      origin: host,
      player: origin,
      integration: "pilot",
      secret: crypto.randomUUID(),
      account: "campus",
      campus: "Test campus",
      support: "Help desk",
      alternative: "Book the lab",
      notice: "Photo ID and recording",
      retention: "7 days",
      continuity: "Continue and contact staff",
      reviewers: [exam.manager.learner.id],
    };
    const runtime = {
      ...runtimeEnv,
      CONSTRUCTOR_PROCTOR_JSON: JSON.stringify({ tenant_auth: config }),
    };
    const room = {
      ...sitting("Remote", a.learner.id),
      learners: [a.learner.id, b.learner.id],
      mode: "remote" as const,
      proctored: true,
      supervisors: [supervisor.learner.id],
    };
    await env.HARBOR_DB.prepare(
      "UPDATE assignments SET policy_snapshot_json=json_set(policy_snapshot_json,'$.iframeAllowed',json('true'),'$.allowedEmbedOrigins',json_array(?)) WHERE id=?",
    )
      .bind(host, exam.assignmentId)
      .run();
    async function publishPlan(value: ExamSchedule) {
      const res = await request(exam.path + "/schedule", {
        runtime,
        cookie: exam.manager.cookie,
        method: "POST",
        body: { action: "publish", plan: value },
      });
      expect(res.status, await res.clone().text()).toBe(200);
      return res.json<ScheduleWorkspace>();
    }
    const launch = (
      checkin: string,
      cookie = a.cookie,
      headers: HeadersInit = { "x-harbor-frame-mode": "iframe", "x-harbor-embed-origin": host },
    ) =>
      request("/api/launch/student", {
        method: "POST",
        cookie,
        headers,
        runtime,
        body: { assignmentId: exam.assignmentId, checkin },
      });
    const check = () =>
      request("/api/student/assignments/" + exam.assignmentId + "/check-in", {
        runtime,
        cookie: a.cookie,
        method: "POST",
        body: { action: "start" },
      });
    const staff = (cookie = exam.manager.cookie, body?: unknown) =>
      request(exam.path + "/supervision", {
        runtime,
        cookie,
        ...(body ? { method: "POST", body } : {}),
      });
    return { a, b, supervisor, exam, runtime, room, publishPlan, launch, check, staff, config };
  }

  it("requires campus configuration and an audited accessible replacement before the ordinary grade path", async () => {
    const { a, b, exam, room, publishPlan } = await pilot();
    expect(
      (await exam.read(plan(room))).issues.some((i) => i.message.includes("Configure Constructor")),
    ).toBe(true);
    expect((await publishPlan(plan(room))).published).toBe(true);
    expect((await exam.launch(a.cookie)).status).toBe(403);
    const moved = plan(
      { ...room, learners: [b.learner.id] },
      sitting("Accessible lab", a.learner.id),
    );
    expect((await publishPlan(moved)).issues.some((i) => i.message.includes("reason"))).toBe(true);
    expect((await exam.launch(a.cookie)).status).toBe(403);
    moved.changeReason = "Accessible workstation approved";
    const approved = await publishPlan(moved);
    expect(approved.changes[0]?.reason).toBe(moved.changeReason);
    expect(approved.people.find((p) => p.id === a.learner.id)?.seat).toMatchObject({
      name: "Accessible lab",
      seconds: 1800,
    });
    const boot = await startStudent(exam, a.cookie);
    expect(boot.deliveryPolicy.timeLimitSeconds).toBe(1800);
    await verifyGrade(await event(boot, 1, "submit.requested", answers(boot)), runtimeEnv);
    expect((await exam.launch(b.cookie)).status).toBe(403);
  });

  it("invalidates check-in when a learner changes remote sittings and rejects a different provider session", async () => {
    const { room, publishPlan, config, check, launch, exam, a, runtime } = await pilot();
    let mismatch = false;
    network.use(
      http.get(config.origin + "/*", ({ request: req }) =>
        Response.json({
          sessionId: mismatch ? "someone-else" : new URL(req.url).pathname.split("/").at(-3),
          accountId: config.account,
          status: "started",
        }),
      ),
    );
    await publishPlan(plan(room));
    const session = async () => {
      const { form } = await (await check()).json<{ form: { token: string } }>();
      return String(
        (await jwtVerify(form.token, new TextEncoder().encode(config.secret))).payload.sessionId,
      );
    };
    const first = await session();
    const changed = await publishPlan(plan({ ...room, name: "Replacement sitting" }));
    expect(changed.published).toBe(true);
    const second = await session();
    expect(first).not.toBe(second);
    expect((await launch(first)).status).toBe(403);
    mismatch = true;
    expect((await launch(second)).status).toBe(503);
    const readiness = await request(
      "/api/student/assignments/" + exam.assignmentId + "/readiness",
      {
        runtime,
        method: "POST",
        cookie: a.cookie,
        body: { action: "inspect", device: crypto.randomUUID() },
      },
    );
    expect(await readiness.json()).toMatchObject({
      requirements: { proctor: { support: config.support, alternative: config.alternative } },
    });
  });
  it("binds live admission to the published learner and frame and isolates incident evidence from staff and grades", async () => {
    const { a, b, supervisor, exam, room, runtime, config, publishPlan, check, launch, staff } =
      await pilot();
    const published = await publishPlan(plan(room));
    expect(published.published, JSON.stringify(published.issues)).toBe(true);
    let status = "ready_to_start",
      accountId = config.account;
    const key = new TextEncoder().encode(config.secret);
    const calls: string[] = [];
    network.use(
      http.all(config.origin + "/*", async ({ request: req }) => {
        const path = new URL(req.url).pathname;
        const id = path.split("/").at(-3);
        await jwtVerify(req.headers.get("Authorization")!.slice(4), key);
        calls.push(path);
        if (status === "outage") return new Response(null, { status: 503 });
        if (req.method === "POST") return Response.json({ message: "finished" });
        return Response.json({ accountId, sessionId: id, status });
      }),
    );
    const res = await check();
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.clone().json(), calls.join(",")).toMatchObject({ state: "Pending review" });
    const { form } = await res.json<{ form: { url: string; token: string } }>();
    expect(form.url).toBe(config.origin + "/integration/simple/pilot/start/");
    const { payload } = await jwtVerify(form.token, key);
    const sessionId = String(payload.sessionId);
    expect(payload).toMatchObject({
      userId: sessionId,
      duration: 30,
      sessionUrl: origin + "/?checkin=" + sessionId,
    });
    expect(JSON.stringify(payload)).not.toContain(a.learner.id);
    expect((await launch(sessionId)).status).toBe(403);
    status = "late_to_start";
    expect(await (await launch(sessionId)).text()).toContain("Declined");
    status = "outage";
    expect((await launch(sessionId)).status).toBe(503);
    status = "started";
    accountId = "different-campus";
    expect((await launch(sessionId)).status).toBe(503);
    accountId = config.account;
    expect((await launch(sessionId, b.cookie)).status).toBe(403);
    expect((await launch(sessionId, a.cookie, {})).status).toBe(403);
    expect((await launch("wrong-session")).status).toBe(403);
    expect(
      await env.HARBOR_DB.prepare("SELECT count(*) FROM attempt_entries WHERE assignment_id=?")
        .bind(exam.assignmentId)
        .first("count(*)"),
    ).toBe(0);
    const frameCookie = res.headers.get("set-cookie")!;
    expect(frameCookie).toContain("Secure; HttpOnly; SameSite=None");
    const cookie = frameCookie.split(";")[0]!;
    const enter = (id: string, credential: string) =>
      request("/api/proctor/entry", {
        runtime,
        cookie: credential,
        method: "POST",
        body: { checkin: id },
        headers: { "x-harbor-frame-mode": "iframe", "x-harbor-embed-origin": config.origin },
      });
    expect((await enter(sessionId, "")).status).toBe(403);
    expect((await enter(sessionId, b.cookie)).status).toBe(403);
    expect(await (await enter(sessionId, cookie)).json()).toMatchObject({
      id: exam.assignmentId,
      room: "Remote",
    });
    expect((await request("/api/auth/session", { runtime, cookie })).status).toBe(401);
    const admitted = await launch(sessionId, cookie);
    expect(admitted.status, await admitted.clone().text()).toBe(201);
    const { bootstrapToken } = await admitted.json<BootstrapEnvelope>();
    const boot = await request("/api/bootstrap", {
      runtime,
      method: "POST",
      cookie,
      body: { bootstrapToken, clientSessionId: "monitor-client" },
      headers: { "x-harbor-frame-mode": "iframe", "x-harbor-embed-origin": config.origin },
    });
    expect(boot.status, await boot.clone().text()).toBe(200);
    const attempt = await boot.json<BootstrapPayload>();
    expect(attempt.deliveryPolicy.standaloneAllowed).toBe(false);
    const headers = { "x-harbor-frame-mode": "iframe", "x-harbor-embed-origin": config.origin };
    const manifest = "/api/content/manifest?attemptId=" + attempt.attemptId;
    expect((await request(manifest, { runtime, headers, cookie: b.cookie })).status).toBe(403);
    expect((await request(manifest, { runtime, headers, cookie })).status).toBe(200);
    expect(
      (
        await request("/api/bootstrap", {
          runtime,
          method: "POST",
          headers,
          cookie: b.cookie,
          body: { bootstrapToken, clientSessionId: "monitor-client" },
        })
      ).status,
    ).toBe(403);
    const send = async (sequenceNumber: number, type: string, payload: unknown) =>
      request("/api/attempts/" + attempt.attemptId + "/events", {
        headers,
        runtime,
        cookie,
        method: "POST",
        body: {
          attemptId: attempt.attemptId,
          sequenceNumber,
          type,
          payload,
          eventId: "test-" + sequenceNumber,
          idempotencyKey: "test-" + sequenceNumber,
          clientTimestamp: new Date().toISOString(),
          clientSessionId: "monitor-client",
          itemRef: attempt.session.currentItemRef,
        },
      });
    const saved = await send(1, "response.changed", {
      responseKey: "RESPONSE",
      responseState: { itemState: { responseVariables: [{ identifier: "RESPONSE", value: "B" }] } },
    });
    expect(saved.status, await saved.clone().text()).toBe(200);
    const { receiptId } = await saved.json<{ receiptId: string }>();

    const report = {
      sessionId,
      accountId,
      conclusion: "accepted",
      warnings: [{ type: "FLAG" }],
      archive: "https://sensitive.invalid/id.jpg",
      comment: "private-recording",
    };
    const callback = (token: string) =>
      request("/api/proctor/review", {
        method: "POST",
        runtime,
        headers: { Authorization: "JWT " + token },
        body: report,
      });
    expect((await callback(form.token)).status).toBe(401);
    const signed = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setExpirationTime("25s")
      .sign(key);
    expect((await callback(signed)).status).toBe(200);
    const watch = await (await staff(supervisor.cookie)).json<Watch>();
    const row = watch.rows.find((r) => r.id === a.learner.id)!;
    expect(row.proctor).toMatchObject({ reviewer: false, disposition: null, state: "Admitted" });
    expect(JSON.stringify(watch)).not.toMatch(/sensitive.invalid|private-recording|archive/);
    expect(JSON.stringify(watch)).not.toContain(config.secret);
    const review = { learner: a.learner.id, incident: row.proctor?.incident, kind: "evidence" };
    expect((await staff(supervisor.cookie, review)).status).toBe(403);
    const archive = await (await staff(undefined, review)).json<{ url: string; token: string }>();
    expect(archive.url).toBe(
      config.origin + "/integration/simple/pilot/archive/" + sessionId + "/",
    );
    expect((await jwtVerify(archive.token, key)).payload.sessionId).toBe(sessionId);
    const disposition = { ...review, kind: "disposition", resolution: "Cleared" };
    expect((await staff(supervisor.cookie, disposition)).status).toBe(403);
    expect((await staff(undefined, disposition)).status).toBe(200);
    await callback(signed);
    const updated = await (await staff()).json<Watch>();
    expect(updated.rows.find((r) => r.id === a.learner.id)?.proctor?.disposition).toBe("Cleared");
    expect(
      await env.HARBOR_DB.prepare("SELECT id FROM attempt_results WHERE attempt_id=?")
        .bind(attempt.attemptId)
        .first(),
    ).toBeNull();
    status = "outage";
    await env.HARBOR_DB.prepare("UPDATE proctor_sessions SET checked='2000-01-01' WHERE id=?")
      .bind(sessionId)
      .run();
    const help = await request("/api/student/attempts/" + attempt.attemptId + "/help", {
      runtime,
      cookie: a.cookie,
      method: "POST",
      body: { pending: 0 },
    });
    expect(await help.json()).toMatchObject({
      continuity: expect.stringContaining(config.continuity),
    });
    status = "started";
    const afterOutage = await (await staff()).json<Watch>();
    expect(afterOutage.rows.find((r) => r.id === a.learner.id)?.live?.lastSaveReceiptId).toBe(
      receiptId,
    );
    await verifyGrade(await send(2, "submit.requested", answers(attempt)), runtime);
    expect(
      (await (await staff()).json<Watch>()).rows.find((r) => r.id === a.learner.id)?.proctor?.state,
    ).toBe("Finished");
    expect(calls.at(-1)).toBe(
      "/api/v2/integration/simple/pilot/sessions/" + sessionId + "/finish/",
    );
  });
  it("supervision reconciles all 240 seats and only extends the 33 active Room B students", async () => {
    const lead = await identity(),
      supervisor = await identity();
    const exam = await setup([lead.learner.id]);
    await grant(supervisor.learner.id, "invigilator", exam.assignmentId);
    const db = env.HARBOR_DB;
    await db
      .prepare(`WITH RECURSIVE series(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM series WHERE i<239)
 INSERT INTO harbor_learners(id,tenant_id,display_name,created_at,updated_at) SELECT 'seat'||i,'tenant_auth','Seat '||i,datetime('now'),datetime('now') FROM series`)
      .run();
    await db
      .prepare(
        "INSERT INTO assignment_learner_targets(id,assignment_id,learner_id,created_at) SELECT 'target'||id,?,id,datetime('now') FROM harbor_learners WHERE id LIKE 'seat%'",
      )
      .bind(exam.assignmentId)
      .run();
    const ids = [lead.learner.id, ...Array.from({ length: 239 }, (_, i) => "seat" + (i + 1))];
    const rooms = ["Main hall", "Room B", "Testing center", "Remote"].map((name, i) => ({
      ...sitting(name, ids[0]!),
      capacity: 240,
      learners: ids.slice([0, 180, 215, 230][i], [180, 215, 230, 240][i]),
      supervisors: i === 1 ? [supervisor.learner.id] : [],
    }));
    const published = await exam.read(plan(...rooms));
    expect(published.published, JSON.stringify(published.issues)).toBe(true);
    const boot = await startStudent(exam, lead.cookie);
    await db
      .prepare(`INSERT INTO attempt_entries(id,assessment_version_id,assignment_id,launch_mode,actor_kind,actor_id,actor_display_name,delivery_policy_snapshot,assignment_policy_snapshot,launch_snapshot_json,manifest_object_key,current_item_id,current_item_href,created_at)
 SELECT 'attempt_'||l.id,e.assessment_version_id,e.assignment_id,e.launch_mode,e.actor_kind,l.id,l.display_name,e.delivery_policy_snapshot,e.assignment_policy_snapshot,e.launch_snapshot_json,e.manifest_object_key,e.current_item_id,e.current_item_href,e.created_at FROM attempt_entries e JOIN harbor_learners l ON l.id LIKE 'seat%' WHERE e.id=? AND l.id NOT IN ('seat179','seat214','seat239')`)
      .bind(boot.attemptId)
      .run();
    for (const n of [175, 176, 177, 178, 213, 238]) {
      const res = await event({ ...boot, attemptId: "attempt_seat" + n }, 1, "submit.requested", {
        requestedAt: new Date().toISOString(),
      });
      expect(await res.json()).toMatchObject({ outcome: "accepted" });
    }
    const admin = monitor(exam),
      local = monitor(exam, supervisor.cookie);
    await admin.read({
      kind: "open",
      category: "Connection",
      learner: "seat2",
      notes: "Network down",
    });
    await local.read({
      kind: "open",
      category: "Device",
      learner: "seat180",
      notes: "Loaner required",
    });
    await local.read({ kind: "attendance", learner: "seat214", mark: "Absent" });
    await db
      .prepare(
        "INSERT INTO readiness_checks(assignment_id,learner_id,configuration,device,reference,checked_at,issue) VALUES(?,'seat239','old','dev','ref',?,'secure')",
      )
      .bind(exam.assignmentId, new Date().toISOString())
      .run();
    const before = await admin.status();
    expect(totals(before.rows)).toEqual({
      active: 231,
      submitted: 6,
      waiting: 3,
      unknown: 0,
      attention: 3,
    });
    expect(
      rooms.map((room) => totals(before.rows.filter((r) => r.room === room.name)).attention),
    ).toEqual([1, 1, 0, 1]);
    const connection = before.incidents.find((i) => i.category === "Connection")!;
    await admin.read({ kind: "resolve", id: connection.id, resolution: "Reconnected" });
    const help = await request("/api/student/attempts/" + boot.attemptId + "/help", {
      cookie: lead.cookie,
      method: "POST",
      body: { pending: 1, request: true },
    });
    expect(help.status).toBe(200);
    const later = await admin.status();
    expect(totals(later.rows).attention).toBe(3);
    expect(later.rows.find((r) => r.id === "seat2")?.flags).toEqual([]);
    expect(later.rows.find((r) => r.id === lead.learner.id)?.flags).toContain("Open incident");
    expect(later.rows.find((r) => r.id === "seat214")?.mark).toBe("Absent");
    expect(
      later.incidents
        .filter((i) => !i.resolved)
        .map((i) => i.category)
        .sort(),
    ).toEqual(["Device", "Student help"]);
    const restricted = await local.status();
    expect(restricted.rows).toHaveLength(35);
    expect(JSON.stringify(restricted)).not.toContain(lead.learner.id);
    for (const room of ["", "Main hall"])
      expect(
        (
          await local.call({
            kind: "preview",
            action: "Extend",
            minutes: 5,
            reason: "Outage",
            room,
          })
        ).status,
      ).toBe(403);
    const extra = await local.preview({ learner: "seat181", action: "Extend", minutes: 2 });
    await local.apply(extra.id);
    const preview = await local.preview({ room: "Room B", action: "Extend", minutes: 5 });
    expect(preview.targets.filter((t) => !t.excluded)).toHaveLength(33);
    expect(
      preview.targets
        .filter((t) => t.excluded)
        .map((t) => t.id)
        .sort(),
    ).toEqual(["seat213", "seat214"]);
    expect((await local.call({ kind: "apply", id: preview.id })).status).toBe(403);
    expect((await admin.call({ kind: "apply", id: preview.id, authorized: true })).status).toBe(
      403,
    );
    const applied = await local.apply(preview.id);
    expect(applied.filter((a) => a.outcome === "Applied")).toHaveLength(33);
    const after = await admin.status();
    for (const row of after.rows) {
      const old = before.rows.find((r) => r.id === row.id)!;
      if (row.room === "Room B" && row.attendance === "Active") {
        expect(Date.parse(row.live!.deadline!) - Date.parse(old.live!.deadline!)).toBe(
          row.id === "seat181" ? 420000 : 300000,
        );
      } else expect(row.live?.deadline).toEqual(old.live?.deadline);
    }
    expect(
      after.history.every(
        (h) => h.actor === supervisor.learner.id && h.reason === "Power interruption",
      ),
    ).toBe(true);
  }, 60000);
  it("supervision enforces pauses at commit, separates pending work and redacts evidence", async () => {
    const student = await identity(),
      other = await identity();
    const exam = await setup([student.learner.id]);
    const admin = monitor(exam);
    const boot = await startStudent(exam, student.cookie);
    const path = "/api/student/attempts/" + boot.attemptId + "/help";
    const body = { pending: 2, submitting: true, request: true };
    expect((await request(path, { method: "POST", cookie: other.cookie, body })).status).toBe(403);
    const signal = async () =>
      (await request(path, { method: "POST", cookie: student.cookie, body })).json<HelpState>();
    expect((await signal()).help).toBe("Sent");
    const first = await admin.status();
    expect(first.rows[0]).toMatchObject({ pending: 2, submitting: true, attendance: "Active" });
    const id = first.incidents[0]!.id;
    await admin.read({ kind: "acknowledge", id });
    expect((await signal()).help).toBe("Acknowledged");
    const pause = await admin.preview({ action: "Pause" });
    expect(await admin.apply(pause.id)).toMatchObject([{ outcome: "Applied" }]);
    expect((await signal()).paused).toBeTruthy();
    const save = () =>
      event(boot, 1, "response.changed", {
        responseKey: "RESPONSE",
        responseState: {
          itemState: { responseVariables: [{ identifier: "RESPONSE", value: "private-response" }] },
        },
      });
    expect((await save()).status).toBe(423);
    const resume = await admin.preview({ action: "Resume" });
    expect(await admin.apply(resume.id)).toMatchObject([{ outcome: "Applied" }]);
    const accepted = await save();
    expect(accepted.status).toBe(200);
    const saved = await accepted.json<{ receiptId: string }>();
    await admin.read({ kind: "resolve", id, resolution: "Fixed" });
    const status = await admin.status();
    expect(status.incidents).toHaveLength(1);
    expect(status.rows[0]?.live?.saved).toBeTruthy();
    expect(status.rows[0]?.live?.lastSaveReceiptId).toBe(saved.receiptId);
    expect(status.rows[0]?.flags).toContain("Updates pending");
    const audit = await admin.read({ kind: "timeline", learner: student.learner.id });
    expect(JSON.stringify([audit, status])).not.toContain("private-response");
    expect(JSON.stringify(audit)).toContain("override");
  });

  it("supervision records each disposition when a candidate has finished by authorization", async () => {
    const a = await identity(),
      b = await identity();
    const exam = await setup([a.learner.id, b.learner.id]);
    const admin = monitor(exam);
    const first = await startStudent(exam, a.cookie);
    const second = await startStudent(exam, b.cookie);
    await admin.read({ kind: "attendance", learner: b.learner.id, mark: "Late" });
    const preview = await admin.preview({ action: "Extend", minutes: 5 });
    expect(preview.targets.filter((t) => !t.excluded)).toHaveLength(2);
    const receipt = await event(first, 1, "submit.requested", {
      requestedAt: new Date().toISOString(),
    });
    const final = await receipt.json<{ receiptId: string }>();
    expect(final).toMatchObject({ outcome: "accepted", attemptStatus: "submitted" });
    const delayed = await event(first, 2, "response.changed", {
      responseKey: "RESPONSE",
      responseState: {
        itemState: { responseVariables: [{ identifier: "RESPONSE", value: "private-late" }] },
      },
    });
    expect(await delayed.json()).toMatchObject({ outcome: "late_preserved" });
    const result = await admin.apply(preview.id);
    expect(result.find((r) => r.attempt_id === first.attemptId)).toMatchObject({
      outcome: "Excluded: Submitted",
    });
    expect(result.find((r) => r.attempt_id === second.attemptId)).toMatchObject({
      outcome: "Applied",
    });
    const data = await admin.status();
    expect(data.history).toHaveLength(2);
    expect(data.rows.find((r) => r.id === b.learner.id)?.mark).toBe("Late");
    expect(data.rows.find((r) => r.id === a.learner.id)?.live?.receipt).toBe(final.receiptId);
    expect(data.rows.find((r) => r.id === a.learner.id)?.flags).toContain("Late work for review");
    expect(JSON.stringify(data)).not.toContain("private-late");
    await admin.read({
      kind: "open",
      category: "Submission",
      learner: a.learner.id,
      notes: "Review delayed updates",
    });
    const incident = (await admin.status()).incidents.find((i) => i.attempt_id === first.attemptId);
    expect(incident).toBeDefined();
    await admin.read({
      kind: "resolve",
      id: incident!.id,
      resolution: "Confirmed the original receipt",
    });
    const reviewed = (await admin.status()).rows.find((r) => r.id === a.learner.id);
    expect(reviewed?.flags).not.toContain("Late work for review");
    expect(reviewed?.live?.receipt).toBe(final.receiptId);
    expect((await admin.call({ kind: "apply", id: preview.id, authorized: true })).status).toBe(
      403,
    );
    expect(
      (
        await admin.call({
          kind: "preview",
          action: "Transfer",
          learner: b.learner.id,
          code: "loaner-client",
          reason: "Broken display",
        })
      ).status,
    ).toBe(400);
    const transfer = await admin.preview({
      action: "Transfer",
      identityVerified: "verified",
      learner: b.learner.id,
      code: "loaner-client",
    });
    expect(await admin.apply(transfer.id)).toMatchObject([
      { outcome: "Applied", attempt_id: second.attemptId },
    ]);
    const ns = env.ATTEMPT_COORDINATOR;
    const session = (client: string) =>
      ns.get(ns.idFromName(second.attemptId)).fetch("https://harbor-attempt.local/session", {
        headers: {
          "x-harbor-attempt-id": second.attemptId,
          "x-harbor-client-session-id": client,
        },
      });
    expect((await session("monitor-client")).status).toBe(409);
    expect((await session("loaner-client")).status).toBe(200);
  });
});
