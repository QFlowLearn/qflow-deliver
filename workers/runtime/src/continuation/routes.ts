import { profilesForSitting } from "../accommodations/profiles";
import type { DeliveryManifest } from "@harbor/content-model";
import { collectionActions, type ContinuationReport } from "@harbor/attempt-protocol";
import { withAssignment, type InstructorContext } from "../routes/instructor/context";
import {
  readOverridesByLearner,
  readTargetedLearners,
} from "../routes/instructor/services/roster-data";
import { applyAssignmentLearnerPolicyOverrides } from "../routes/instructor/services/policy-overrides";
import { readAssignment } from "../routes/assignments";
import { readJsonObject } from "../routes/route-request-utils";
import { requireHarborSessionContext } from "../routes/auth/session";
import type { AppContext } from "../routes/hono-utils";
import { reject } from "../institution/catalog";
import { schedule } from "../scheduling/store";
import { assertDeliverySafeItemXml } from "../qti/secure-delivery";
import { policy, ledger, fingerprint, pendingDecision } from "./ledger";
import { sha256Hex } from "../publish/digest";
import { readAuthoritativeSession } from "../routes/student/bootstrap";
import type { Env } from "../env";

async function inspect(env: Env, id: string) {
  const db = env.HARBOR_DB,
    a = await readAssignment(db, id),
    version = a.assessmentVersionId,
    p = a.policySnapshot;
  const { live, draft } = await schedule(db, id);
  const issues: string[] = [],
    inventory: string[] = [];
  const key = await db
    .prepare("SELECT manifest_object_key FROM assessment_versions WHERE id=?")
    .bind(version)
    .first<string>("manifest_object_key");
  const obj = key && (await env.CONTENT_BUCKET.get(key));
  if (!obj) reject("Restore the published form before qualification.", 409);
  const manifest = await obj.json<DeliveryManifest>();
  if (manifest.assessmentVersionId !== version) reject("Published version mismatch.", 409);
  if (
    manifest.assessmentInstructions?.some((block) =>
      /"(?:src|href|url)"\s*:/.test(JSON.stringify(block.content)),
    )
  )
    issues.push(
      "Keep media in the questions or use connected delivery for illustrated instructions.",
    );
  const timing = manifest.qtiTiming;
  if (
    p.maxAttempts !== 1 ||
    p.navigationMode !== "free" ||
    manifest.testSequence ||
    manifest.questionGroups?.some((g) => g.mode === "staged") ||
    manifest.deliveryPolicySnapshot.submissionMode === "individual"
  )
    issues.push(
      "Use one attempt on a fixed form with free navigation and simultaneous submission.",
    );
  if (
    timing &&
    [...timing.sections, ...timing.testParts, ...timing.itemRefs].some((i) => i.timeLimits)
  )
    issues.push("Section and question timers require connected delivery.");
  if (
    p.secureBrowserRequired ||
    p.safeExamBrowser ||
    p.proctoringProvider ||
    live?.plan.rooms.some((r) => r.mode !== "on-site")
  )
    issues.push("Use a staffed on-site sitting without a secure browser or online proctor.");
  if (draft) issues.push("Publish the sitting changes first.");
  if (!p.timeLimitSeconds && !live?.defaults?.minutes && !live)
    issues.push("Set a time limit before preparing devices.");
  const learners = (await readTargetedLearners(db, id)).filter(
    (l) => !live || Object.hasOwn(live.seats, l.learner_id),
  );
  const overrides = await readOverridesByLearner(
    db,
    id,
    learners.map((l) => l.learner_id),
  );
  const profile = learners.length
    ? await profilesForSitting(
        db,
        learners[0]!.tenant_id,
        learners.map((l) => l.learner_id),
        new Date().toISOString(),
      )
    : null;
  for (const learner of learners) {
    if (
      profile?.(learner.learner_id, overrides.get(learner.learner_id)).shellTools.calculator ===
      "scientific"
    )
      issues.push(
        learner.display_name +
          " needs an approved scientific calculator alternative before offline preparation.",
      );
    const key = learner.learner_id;
    const effective = applyAssignmentLearnerPolicyOverrides(
      p,
      overrides.get(key)?.policyOverrides ?? {},
    );
    if (
      effective.navigationMode !== "free" ||
      effective.secureBrowserRequired ||
      effective.safeExamBrowser ||
      effective.maxAttempts !== 1 ||
      (!effective.timeLimitSeconds && !live?.seats[key]?.seconds)
    )
      issues.push(
        learner.display_name +
          " needs a separate connected sitting. Preserve their assigned navigation, timing and browser rules.",
      );
  }
  const assets = new Set<string>(),
    types = new Set<string>();
  let math = 0;
  for (const [index, i] of Object.values(manifest.items).entries()) {
    const label = "Question " + (index + 1);
    if (i.adaptive || i.timeDependent || i.timeLimits) {
      issues.push(label + " requires connected timing or adaptive delivery.");
      continue;
    }
    for (const asset of i.assetIds) assets.add(asset);
    const object = await env.CONTENT_BUCKET.get(i.deliveryObjectKey);
    if (!object) {
      issues.push(label + " is missing. Republish its candidate copy.");
      continue;
    }
    const xml = await object.text();
    try {
      assertDeliverySafeItemXml(xml);
    } catch {
      issues.push(label + " needs a safe candidate copy.");
      continue;
    }
    if (/<math\b/i.test(xml)) math++;
    if (
      /<(?:script|style|iframe|link|object|audio|video|qti-template-processing|qti-include)\b|(?:src|href)\s*=\s*["'](?:https?:|\/\/)|@font-face/i.test(
        xml,
      )
    )
      issues.push(
        label + " needs embedded, local images and system fonts. Remove external dependencies.",
      );
    for (const match of xml.matchAll(/<(qti-[\w-]+-interaction)\b/g)) types.add(match[1]);
  }
  for (const t of types)
    if (
      ![
        "qti-choice-interaction",
        "qti-text-entry-interaction",
        "qti-extended-text-interaction",
      ].includes(t)
    )
      issues.push(t + " requires connected delivery.");
  for (const key of assets) {
    const asset = manifest.assets[key];
    if (!asset || !asset.sha256 || !/^image\/(png|jpeg|webp|gif)$/.test(asset.mediaType)) {
      issues.push("Replace " + (asset?.href ?? key) + " with a checksummed local image.");
      continue;
    }
    const meta = await env.CONTENT_BUCKET.head(asset.objectKey);
    if (!meta || meta.size !== asset.sizeBytes)
      issues.push("Restore or republish " + asset.href + ".");
  }
  inventory.push(
    Object.keys(manifest.items).length + " questions",
    assets.size + " assets",
    math + " with MathML",
    (manifest.questionGroups?.length ?? 0) + " groups",
    "System fonts",
    ...Array.from(types, (t) => t.slice(4, -12)),
  );
  return { version, issues, inventory };
}
export function continuation(c: InstructorContext) {
  c.header("Cache-Control", "private, no-store");
  return withAssignment(c, async ({ db, env }, id) => {
    const actor = c.get("staffActor").actorId,
      now = new Date().toISOString();
    const form = await inspect(env, id);
    const prior = await policy(db, id);
    const revision = await fingerprint(db, id);
    if (c.req.method === "POST") {
      const input = await readJsonObject(c.req.raw);
      const reason = typeof input.reason === "string" ? input.reason.trim() : "";
      if (!reason || reason.length > 400) reject("Enter the recovery instructions or decision.");
      const log = (action: string, learner: string | null) =>
        db
          .prepare(
            "INSERT INTO continuation_review(assignment,learner,action,reason,actor,at) VALUES(?,?,?,?,?,?)",
          )
          .bind(id, learner, action, reason, actor, now);
      if (input.action === "policy") {
        const minutes = Number(input.minutes);
        if (!Number.isInteger(minutes) || minutes < 0 || minutes > 240)
          reject("Use 1–240 minutes or connected delivery.");
        if (minutes && form.issues.length)
          reject("Resolve form issues or choose connected delivery.", 409);
        if (
          await db
            .prepare(
              "SELECT 1 FROM attempt_entries WHERE assignment_id=? AND actor_kind='student-learner' LIMIT 1",
            )
            .bind(id)
            .first()
        )
          reject("Delivery mode is fixed after a student starts. Use another sitting.", 409);
        const write = minutes
          ? db
              .prepare("INSERT OR REPLACE INTO continuation_policy VALUES (?,?,?,?,?,?,?)")
              .bind(id, form.version, minutes, reason, revision, actor, now)
          : db.prepare("DELETE FROM continuation_policy WHERE assignment=?").bind(id);
        await db.batch([
          write,
          log(minutes ? "Continuation · " + minutes + " min" : "Connected", null),
        ]);
      } else if (prior && input.action === "decision") {
        const hash = await pendingDecision(db, id);
        if (!hash) reject("No outstanding devices.");
        await log("Close with exceptions " + hash, null).run();
      } else {
        const action = collectionActions.find((a) => a === input.action);
        if (
          !prior ||
          !action ||
          typeof input.learner !== "string" ||
          !(await ledger(db, id)).some((r) => r.learner === input.learner)
        )
          reject("Choose a learner and collection status.");
        await log(action, input.learner).run();
      }
    }
    const settings = await policy(db, id);
    if (settings && settings.revision !== revision)
      form.issues.push("Sitting changed. Recheck the delivery policy before preparing devices.");
    const history = (
      await db
        .prepare(
          "SELECT at,actor,learner,action,reason FROM continuation_review WHERE assignment=? ORDER BY id DESC",
        )
        .bind(id)
        .all<ContinuationReport["history"][number]>()
    ).results;
    return c.json({
      ...form,
      policy: settings,
      rows: await ledger(db, id),
      history,
    } satisfies ContinuationReport);
  });
}

export async function prepared(c: AppContext) {
  const { learner } = await requireHarborSessionContext(c.req.raw, c.env);
  const db = c.env.HARBOR_DB,
    b = await readJsonObject(c.req.raw);
  if (
    typeof b.attempt !== "string" ||
    typeof b.device !== "string" ||
    !b.device ||
    typeof b.count !== "number" ||
    !Number.isSafeInteger(b.count) ||
    b.count < 1
  )
    reject("Invalid device verification.");
  const row = await db
    .prepare(
      `SELECT a.assignment_id id,p.revision,p.version,a.manifest_object_key manifest FROM attempt_entries a JOIN continuation_policy p ON p.assignment=a.assignment_id AND p.version=a.assessment_version_id JOIN assignments x ON x.id=p.assignment JOIN assessments t ON t.id=x.assessment_id WHERE a.id=? AND a.actor_id=? AND t.tenant_id=? AND x.status='active'`,
    )
    .bind(b.attempt, learner.id, learner.tenantId)
    .first<{ id: string; version: string; revision: string; manifest: string }>();
  if (
    !row ||
    row.revision !== b.revision ||
    row.version !== b.version ||
    row.revision !== (await fingerprint(db, row.id))
  )
    reject("Verification expired. Reconnect to the assigned exam.", 403);
  const object = await c.env.CONTENT_BUCKET.get(row.manifest);
  const manifest = await object?.json<DeliveryManifest>();
  if (
    !manifest ||
    manifest.assessmentVersionId !== row.version ||
    Object.keys(manifest.items).length !== b.count
  )
    reject("Verify the complete published form.", 409);
  const state = await readAuthoritativeSession(c.env, b.attempt, b.device);
  const deadline = state.timing?.softCloseAt ?? state.timing?.expiresAt;
  if (
    state.transferredAt ||
    state.attemptStatus !== "active" ||
    !deadline ||
    Date.parse(deadline) <= Date.now() ||
    deadline !== b.expires
  )
    reject("Check the current workstation and exam deadline.", 409);
  const device = (await sha256Hex(new TextEncoder().encode(b.device))).slice(0, 12);
  const now = new Date().toISOString();
  await db
    .prepare("INSERT OR REPLACE INTO continuation_devices VALUES(?,?,?,?,?,?)")
    .bind(
      b.attempt,
      row.revision,
      device,
      now,
      deadline,
      JSON.stringify({ count: b.count, rehearsal: b.rehearsal === true }),
    )
    .run();
  return c.json({ at: now });
}
