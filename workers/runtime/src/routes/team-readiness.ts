import { publishLtiOutcomeForAttemptResult } from "../lti/outcomes";
import { resolvePackageAssetReference } from "@harbor/content-model";
import type { TeamView } from "@harbor/attempt-protocol";
import { instructorTeams, teamCommand } from "../results/team-session";
import { readTeamPolicy } from "../results/team-policy";
import { LaunchRequestError } from "../launch/create-preview-attempt";
import { readHarborSessionContext } from "./auth/session";
import { withAssignment, type InstructorContext } from "./instructor/context";
import { readJsonObject } from "./route-request-utils";
import { readAttemptIdParam } from "./route-params";
import type { AppContext } from "./hono-utils";
import { loadAttemptContentContext, buildAssetUrl, projectInstructions } from "./student/content";
import { requireAllowedDeliveryContext } from "./delivery-context";
import { isUnsafeSafeExamBrowserUserAgentFallbackEnabled } from "../security/safe-exam-browser";

export function staffTeams(c: InstructorContext) {
  c.header("Cache-Control", "private, no-store");
  return withAssignment(c, async ({ db, tenantId }, id) => {
    const body = c.req.method === "POST" ? await readJsonObject(c.req.raw) : undefined;
    const dashboard = await instructorTeams(db, id, tenantId, c.get("staffActor").actorId, body);
    if (body?.action === "release") {
      const rows = await db
        .prepare(
          "SELECT r.id result,e.id attempt,r.result_finalization_id finalization FROM attempt_entries e JOIN lti_attempt_launches l ON l.attempt_id=e.id JOIN attempt_results r ON r.attempt_id=e.id WHERE e.assignment_id=? AND r.status IN ('complete','rescored')",
        )
        .bind(id)
        .all<{ result: string; attempt: string; finalization: string }>();

      for (const row of rows.results)
        await publishLtiOutcomeForAttemptResult({
          db,
          env: c.env,
          attemptId: row.attempt,
          attemptResultId: row.result,
          resultFinalizationId: row.finalization,
          scoredAt: new Date().toISOString(),
        });
    }
    return c.json(dashboard);
  });
}
export async function studentTeams(c: AppContext) {
  const db = c.env.HARBOR_DB,
    attemptId = readAttemptIdParam(c);
  c.header("Cache-Control", "private, no-store");
  const user = (await readHarborSessionContext(c.req.raw, c.env))?.learner;
  if (!user) throw new LaunchRequestError(403, "Sign in to join your team.");
  const row = await db
    .prepare(`SELECT r.id submitted,e.assignment_id assignment,e.assessment_version_id version FROM attempt_entries e JOIN assignments a ON a.id=e.assignment_id AND a.assessment_version_id=e.assessment_version_id
 LEFT JOIN attempt_results r ON r.attempt_id=e.id AND r.status IN ('complete','rescored') WHERE e.id=? AND e.actor_kind='student-learner' AND e.actor_id=?`)
    .bind(attemptId, user.id)
    .first<{ submitted: string | null; assignment: string; version: string }>();
  if (row && !row.submitted && c.req.method === "GET") return c.json(null);
  if (!row?.submitted)
    throw new LaunchRequestError(403, "A submitted individual attempt is required.");
  const p = await readTeamPolicy(db, row.version);
  if (!p) return c.json(null);
  const context = await loadAttemptContentContext({ db, bucket: c.env.CONTENT_BUCKET, attemptId });
  const deliveryContext = await requireAllowedDeliveryContext({
    request: c.req.raw,
    deliveryPolicy: context.deliveryPolicy,
    allowUnsafeSafeExamBrowserUserAgentFallback: isUnsafeSafeExamBrowserUserAgentFallbackEnabled(
      c.env.ALLOW_UNSAFE_SEB_USER_AGENT_FALLBACK,
    ),
  });
  const current = await teamCommand(
    db,
    row.assignment,
    p,
    user.id,
    c.req.method === "POST" ? await readJsonObject(c.req.raw) : undefined,
  );
  if (!current) return c.json(null);
  const view: TeamView = {
    ...current,
    instructions: projectInstructions(context, deliveryContext),
    questions: current.questions.map((q) => ({
      ...q,
      images: q.images.map(({ src, alt }) => {
        const item = context.manifest.items[q.id];
        const resolved = resolvePackageAssetReference(item.href, src);
        const asset =
          resolved.ok &&
          Object.values(context.manifest.assets).find(
            (a) => a.href === resolved.href && item.assetIds.includes(a.id),
          );
        if (!asset) throw new LaunchRequestError(409, "The shared exhibit is unavailable.");
        return { alt, url: buildAssetUrl({ attemptId, assetId: asset.id, deliveryContext }) };
      }),
    })),
  };
  return c.json(view);
}
