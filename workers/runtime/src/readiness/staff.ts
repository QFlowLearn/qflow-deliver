import { ledger, policy as continuationPolicy, fingerprint } from "../continuation/ledger";
import { deviceStatus } from "@harbor/attempt-protocol";
import type { CheckRow } from "@harbor/attempt-protocol";
import { profilesForSitting } from "../accommodations/profiles";
import { LaunchRequestError } from "../launch/create-preview-attempt";
import { readAssignment } from "../routes/assignments";
import { withAssignment, type InstructorContext } from "../routes/instructor/context";
import {
  readTargetedLearners,
  readOverridesByLearner,
} from "../routes/instructor/services/roster-data";
import { applyAssignmentLearnerPolicyOverrides } from "../routes/instructor/services/policy-overrides";
import { readJsonObject } from "../routes/route-request-utils";
import { schedule, supervisorRooms } from "../scheduling/store";
import { configuration, contentRequirements } from "./requirements";
import { summarize, readCheck, recordCheck, type CheckRecord } from "./store";

export function staffReadiness(c: InstructorContext) {
  return withAssignment(c, async (scope, id) => {
    const data = await readinessRoster(c, scope, id, c.req.method === "POST");
    const settings = await continuationPolicy(scope.db, id);
    if (settings) {
      const revision = await fingerprint(scope.db, id);
      const byLearner = new Map((await ledger(scope.db, id)).map((row) => [row.learner, row]));
      // Only attach device information to rows already scoped to this supervisor.
      for (const row of data.rows) {
        const device = byLearner.get(row.id);
        if (device)
          row.continuation = {
            version: settings.version,
            device: device.device,
            seen: device.seen,
            status: (device.rehearsal ? "Rehearsal · " : "") + deviceStatus(device, revision),
          };
      }
    }
    return c.json({ rows: data.rows, canArrange: !data.restricted }, 200, {
      "Cache-Control": "no-store",
    });
  });
}
export async function readinessRoster(
  c: InstructorContext,
  scope: import("../routes/instructor/scoped-access").InstructorScopedAccess,
  id: string,
  write = false,
) {
  const { db, tenantId } = scope,
    actor = c.get("staffActor");
  const { live } = await schedule(db, id);
  const restricted = actor.role === "invigilator";
  const rooms = live && restricted ? supervisorRooms(live, actor.actorId) : null;
  if (rooms && !rooms.size) throw new LaunchRequestError(403, "No assigned sitting");
  const assignment = await readAssignment(db, id);
  const roster = (await readTargetedLearners(db, id)).filter(
    (p) =>
      p.tenant_id === tenantId &&
      (!live || Object.hasOwn(live.seats, p.learner_id)) &&
      (!rooms || rooms.has(p.learner_id)),
  );
  const ids = roster.map((p) => p.learner_id);
  const command = write ? await readJsonObject(c.req.raw) : null;
  if (
    command &&
    (!ids.includes(String(command.learnerId)) ||
      typeof command.reason !== "string" ||
      !command.reason.trim() ||
      command.reason.length > 500)
  )
    throw new LaunchRequestError(
      400,
      "Select a student and enter a reason (up to 500 characters).",
    );
  const content = await contentRequirements(
    db,
    c.env.CONTENT_BUCKET,
    assignment.assessmentVersionId,
  );
  const overrides = await readOverridesByLearner(db, id, ids);
  const checks = await db
    .prepare("SELECT * FROM readiness_checks WHERE assignment_id=?")
    .bind(id)
    .all<CheckRecord>();
  const byId = new Map(checks.results.map((row) => [row.learner_id, row]));
  const starts = new Map<string, string[]>();
  const now = new Date().toISOString();
  for (const learner of ids) {
    const at = live?.seats[learner]?.opens ?? now;
    const group = starts.get(at) ?? [];
    group.push(learner);
    starts.set(at, group);
  }
  const previews = new Map<string, string[]>();
  const digests = new Map<string, string>();
  for (const [at, group] of starts) {
    const profiles = await profilesForSitting(db, tenantId, group, at);
    for (const learner of group) {
      const override = overrides.get(learner);
      const policy = applyAssignmentLearnerPolicyOverrides(
        assignment.policySnapshot,
        override?.policyOverrides ?? {},
      );
      const { digest, requirements } = await configuration(
        content,
        policy,
        profiles(learner, override),
        live?.seats[learner]?.proctor,
      );
      previews.set(learner, requirements.supports);
      digests.set(learner, digest);
    }
  }
  if (command) {
    const learner = String(command.learnerId);
    if (!byId.has(learner)) await recordCheck(db, id, learner, digests.get(learner)!, "", null);
    await db
      .prepare(
        "UPDATE readiness_checks SET access_retested_at=NULL,alternative=?, arranged_by=?,arranged_at=? WHERE assignment_id=? AND learner_id=?",
      )
      .bind(String(command.reason).trim(), actor.actorId, now, id, learner)
      .run();
    const updated = await readCheck(db, id, learner);
    if (updated) byId.set(learner, updated);
  }
  const rows: CheckRow[] = roster.map((p) => {
    const key = p.learner_id,
      row = byId.get(key);
    const check = summarize(row, digests.get(key)!);
    if (restricted && check.issue === "access") check.issue = "unsupported";
    return {
      ...check,
      ...(!restricted ? { toolPreview: previews.get(key) } : {}),
      accessReview:
        !restricted && row?.access_requested_at
          ? row.access_retested_at
            ? "Practice received " + row.access_retested_at
            : row.arranged_at
              ? "Alternative arranged · Retest required"
              : "Approved tool blocked · Arrange alternative"
          : undefined,
      id: key,
      name: p.display_name,
      sitting: live?.seats[key].name ?? "Assignment",
      alternative: restricted ? null : (row?.alternative ?? null),
      arrangedBy: restricted ? null : (row?.arranged_by ?? null),
      arrangedAt: row?.arranged_at ?? null,
    };
  });
  return { rows, restricted, live };
}
