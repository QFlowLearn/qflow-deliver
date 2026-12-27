import {
  checkAdvice,
  type CheckIssue,
  type DeliveryPolicySnapshot,
} from "@harbor/attempt-protocol";
import { resolveEffectiveAccommodationSnapshot } from "../accommodations/profiles";
import { createAttemptEntry, LaunchRequestError } from "../launch/create-preview-attempt";
import { issueBootstrapEnvelope } from "../launch/sign-bootstrap";
import { readAssignment } from "../routes/assignments";
import {
  requireHarborSessionContext,
  readHarborSessionContextBySessionId,
} from "../routes/auth/session";
import { evaluateDeliveryContext } from "../routes/delivery-context";
import type { AppContext } from "../routes/hono-utils";
import {
  applyAssignmentLearnerPolicyOverrides,
  readAssignmentLearnerOverride,
} from "../routes/instructor/services/policy-overrides";
import {
  applyLaunchAccommodationsToAttempt,
  buildStudentLaunchActor,
  requireAssignmentTargetEligibility,
} from "../routes/launch";
import { conversation } from "../support/intake";
import { readJsonObject } from "../routes/route-request-utils";
import { readAssignmentIdParam } from "../routes/route-params";
import {
  issueSafeExamBrowserLaunchMetadata,
  verifySafeExamBrowserLaunchToken,
} from "../routes/safe-exam-browser-config";
import { schedule, seatFor } from "../scheduling/store";
import { resolveGeneratedSafeExamBrowserConfigPolicy } from "../security/generated-safe-exam-browser-config";
import { configuration, contentRequirements } from "./requirements";
import { practiceVersion } from "./fixture";
import { recordCheck, readCheck, summarize } from "./store";

export async function studentReadiness(c: AppContext) {
  const db = c.env.HARBOR_DB,
    id = readAssignmentIdParam(c),
    request = c.req.raw;
  const body = await readJsonObject(request);
  const token = typeof body.token === "string" ? body.token : "";
  const claims = token
    ? await verifySafeExamBrowserLaunchToken({ token, secret: c.env.BOOTSTRAP_SIGNING_SECRET })
    : null;
  const auth = claims
    ? await readHarborSessionContextBySessionId(c.env, claims.sessionId)
    : await requireHarborSessionContext(request, c.env);
  if (
    !auth ||
    (claims &&
      (!claims.practice || claims.assignmentId !== id || auth.learner.id !== claims.learnerId))
  )
    throw new LaunchRequestError(403, "Invalid practice session");
  const learnerId = auth.learner.id,
    tenantId = auth.learner.tenantId;
  await requireAssignmentTargetEligibility({ db, learnerId, assignmentId: id });
  const assignment = await readAssignment(db, id);
  if (assignment.status !== "active")
    throw new LaunchRequestError(403, "Practice requires a published assignment");
  const { live } = await schedule(db, id);
  const seat = live ? seatFor(live, learnerId) : null;
  const device = claims?.practice ?? (typeof body.device === "string" ? body.device : "");
  if (typeof device !== "string" || !/^[a-f0-9-]{36}$/.test(device))
    throw new LaunchRequestError(400, "Invalid device marker");
  const override = await readAssignmentLearnerOverride(db, id, learnerId);
  const policy = applyAssignmentLearnerPolicyOverrides(
    assignment.policySnapshot,
    override?.policyOverrides ?? {},
  );
  const snapshot = await resolveEffectiveAccommodationSnapshot({
    db,
    tenantId,
    learnerId,
    assignmentOverride: override,
    now: seat?.opens,
  });
  const content = await contentRequirements(
    db,
    c.env.CONTENT_BUCKET,
    assignment.assessmentVersionId,
  );
  const { requirements, digest } = await configuration(content, policy, snapshot, seat?.proctor);
  async function status(caseId?: string) {
    const row = await readCheck(db, id, learnerId);
    return Response.json(
      { ...summarize(row ?? undefined, digest, device), requirements, caseId },
      { headers: { "cache-control": "no-store" } },
    );
  }
  const record = (issue: CheckIssue | null, attempt?: string) =>
    recordCheck(db, id, learnerId, digest, device, issue, attempt);
  if (body.action === "inspect") return status();
  if (body.action === "help") {
    if (!(await readCheck(db, id, learnerId))) await record(null);
    await db
      .prepare("UPDATE readiness_checks SET help_at=? WHERE assignment_id=? AND learner_id=?")
      .bind(new Date().toISOString(), id, learnerId)
      .run();
    const ticket = await conversation(db, tenantId, learnerId, id, {
      symptom: "Device check",
      urgency: "Blocked start",
    });
    return status(ticket?.id);
  }
  if (
    body.action === "fail" &&
    typeof body.issue === "string" &&
    Object.hasOwn(checkAdvice, body.issue)
  ) {
    await record(body.issue as CheckIssue);
    return status();
  }
  if (body.action === "secure" && requirements.generated) {
    await record("secure");
    return issueSafeExamBrowserLaunchMetadata({
      env: c.env,
      request,
      assignmentId: id,
      practice: device,
    });
  }
  if (body.action !== "practice") throw new LaunchRequestError(400, "Unknown device check");
  if (!claims && body.configuration !== digest.slice(0, 12))
    throw new LaunchRequestError(409, "Setup changed. Check this device again.");
  if (snapshot.shellTools.calculator === "scientific")
    throw new LaunchRequestError(
      409,
      "Scientific calculator requires an approved alternative. Contact exam staff before practice.",
    );
  let delivery: DeliveryPolicySnapshot = {
    launchMode: "institutional-sso",
    navigationMode: policy.navigationMode,
    ...(policy.toolkit
      ? {
          toolkit: {
            exam: {
              ...policy.toolkit.exam,
              reference: policy.toolkit.exam.reference
                ? { title: "Practice sheet", version: "1", text: "A square has four equal sides." }
                : null,
            },
            sections: policy.toolkit.sections.map((s, i) => ({
              id: "sample" + i,
              settings: s.settings.reference
                ? {
                    ...s.settings,
                    reference: {
                      title: "Practice sheet",
                      version: "1",
                      text: "A square has four equal sides.",
                    },
                  }
                : s.settings,
            })),
          },
        }
      : {}),
    timeLimitSeconds: null,
    maxAttempts: 1,
    secureBrowserRequired: policy.secureBrowserRequired,
    secureBrowserProviderHint: policy.secureBrowserProviderHint,
    safeExamBrowser: policy.safeExamBrowser,
    iframeAllowed: policy.iframeAllowed,
    standaloneAllowed: policy.standaloneAllowed,
    allowedEmbedOrigins: policy.allowedEmbedOrigins,
  };
  if (requirements.generated && claims) {
    const resolved = await resolveGeneratedSafeExamBrowserConfigPolicy({
      assignmentPolicy: policy,
      deliveryPolicy: delivery,
      requestUrl: request.url,
      assignmentId: id,
      launchToken: token,
      practice: true,
    });
    if (resolved) delivery = resolved.deliveryPolicy;
  }
  const proof = await evaluateDeliveryContext({ request, deliveryPolicy: delivery });
  if (
    !proof.allowed ||
    (requirements.secure && (!proof.secureBrowserVerified || (requirements.generated && !claims)))
  ) {
    await record("secure");
    throw new LaunchRequestError(403, "Open practice in the approved secure browser.");
  }
  const attempt = await createAttemptEntry({
    db,
    bucket: c.env.CONTENT_BUCKET,
    assessmentVersionId: await practiceVersion(
      c.env,
      tenantId,
      requirements,
      policy.toolkit?.sections.length,
    ),
    launch: { mode: "institutional-sso", actor: buildStudentLaunchActor({ learner: auth }) },
    practicePolicy: delivery,
  });
  await applyLaunchAccommodationsToAttempt({
    db,
    attempt,
    tenantId,
    learnerId,
    assignmentId: null,
    baseAssignmentPolicy: { ...policy, timeLimitSeconds: null },
    accommodationSnapshot: snapshot,
    learnerOverride: null,
  });
  await record(null, attempt.attemptId);
  return Response.json(
    await issueBootstrapEnvelope({ attempt, secret: c.env.BOOTSTRAP_SIGNING_SECRET }),
    { status: 201, headers: { "cache-control": "no-store" } },
  );
}
