import { competencyKey } from "@harbor/attempt-protocol";
import {
  evidenceCatalog,
  selectEvidence,
  evidenceSnapshot,
} from "../instructor/services/competency-evidence";
import { LaunchRequestError } from "../../launch/create-preview-attempt";
import { readExamReview } from "../instructor/services/exam-review";
import type { ExamItemStatistics } from "@harbor/attempt-protocol";

export function authorId(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value)
  )
    throw new LaunchRequestError(400, "Enter the faculty member's Author account ID.");
  return value.toLowerCase();
}

export async function shareReview(
  db: D1Database,
  assignment: string,
  version: string,
  actor: string,
  reader: unknown,
  grant: unknown,
) {
  const id = authorId(reader);
  if (grant === true)
    await db
      .prepare("INSERT OR IGNORE INTO author_review_access VALUES(?,?,?,?,?)")
      .bind(assignment, version, id, actor, new Date().toISOString())
      .run();
  else if (grant === false)
    await db
      .prepare(
        "DELETE FROM author_review_access WHERE assignment_id=? AND version_id=? AND author_id=?",
      )
      .bind(assignment, version, id)
      .run();
  else throw new LaunchRequestError(400, "Choose whether to grant access.");
}

type Access = {
  assignment: string;
  version: string;
  assessment: string;
  publish: string;
  digest: string;
  title: string;
  date: string;
  minimum: number;
};
function json(value: unknown) {
  return Response.json(value, { headers: { "cache-control": "private, no-store" } });
}
function stats(s: ExamItemStatistics) {
  const { scored, fullCredit, pointBiserial, sampleSize, unavailable } = s;
  return { scored, fullCredit, pointBiserial, sampleSize, unavailable };
}

/** Only return explicitly shared assignments from active signed publication links. */
export async function reviewEvidence(db: D1Database, input: Record<string, unknown>) {
  const reader = authorId(input.actorId);
  const tenant = input.qflowTenantId;
  if (typeof tenant !== "string" || !tenant) throw new LaunchRequestError(400, "Tenant required");
  const now = new Date().toISOString();
  const { results } = await db
    .prepare(`SELECT a.id assignment,a.assessment_version_id version,a.title,a.created_at date,
 p.id publish,p.package_sha256 digest,p.qflow_assessment_id assessment,coalesce(policy.minimum_learners,5) minimum
 FROM author_review_access g JOIN assignments a ON a.id=g.assignment_id AND a.assessment_version_id=g.version_id
 JOIN assessments s ON s.id=a.assessment_id
 JOIN qflow_publish_requests p ON p.assessment_id=s.id AND p.tenant_id=s.tenant_id AND p.assessment_version_id=g.version_id
 JOIN qflow_tenant_links l ON l.tenant_id=p.tenant_id AND l.qflow_tenant_id=p.qflow_tenant_id
 LEFT JOIN competency_reporting_policy policy ON policy.tenant_id=p.tenant_id
 WHERE g.author_id=? AND p.qflow_tenant_id=? AND p.status='published' AND l.status='active'
 AND l.effective_at<=? AND (l.expires_at IS NULL OR l.expires_at>?) ORDER BY a.created_at DESC`)
    .bind(reader, tenant, now, now)
    .all<Access>();
  const schema = "qflow.review-evidence.v1";
  if (input.assignment === undefined) return json({ schema, sources: results });
  const source = results.find(
    (x) => x.assignment === input.assignment && x.publish === input.publish,
  );
  if (!source) throw new LaunchRequestError(404, "Review unavailable");
  if (input.scope === "program-evidence-v1") {
    const tenantId = await db
      .prepare("SELECT tenant_id FROM qflow_publish_requests WHERE id=? AND qflow_tenant_id=?")
      .bind(source.publish, tenant)
      .first<string>("tenant_id");
    if (!tenantId) throw new LaunchRequestError(404, "Publication unavailable");
    const { catalog, inventories } = await evidenceCatalog(db, tenantId, [source.assignment]);
    const inventory = inventories.get(source.version);
    if (!inventory) throw new LaunchRequestError(404, "Inventory unavailable");
    const resources = await db
      .prepare(
        "SELECT logical_id id,href FROM delivery_artifacts WHERE assessment_version_id=? AND artifact_type='item'",
      )
      .bind(source.version)
      .all<{ id: string; href: string }>();
    const files = new Map(resources.results.map((r) => [r.id, r.href]));
    const items = [...inventory].map(([id, standards]) => ({
      href: files.get(id) ?? null,
      keys: standards.map(competencyKey),
    }));
    let evidence = null;
    if (
      typeof input.competency === "string" &&
      items.some((i) => i.keys.includes(String(input.competency)))
    ) {
      const selection = selectEvidence(catalog, {
        assignmentIds: [source.assignment],
        section: null,
        policy: input.policy,
        from: input.from,
        to: input.to,
        competency: input.competency,
      });
      const snapshot = await evidenceSnapshot(db, selection, inventories);
      const row = snapshot.rows[0];
      // Exclude faculty notes, report authors and all per-learner fields.
      evidence = {
        at: snapshot.generatedAt,
        status: row.status,
        counts: row.counts,
        items: row.items.map((i) => ({
          href: items[i.number - 1].href,
          learners: i.learners,
          possible: i.possible,
          earned: i.earned,
          missing: i.missing,
          excluded: i.excluded,
          revisions: i.revisions,
        })),
      };
    }
    return json({ schema: "qflow.program-evidence.v1", source, items, evidence });
  }
  const review = await readExamReview(db, source.assignment);
  if (review.versionId !== source.version)
    throw new LaunchRequestError(409, "Assignment version changed");
  if (!review.completed) return json({ schema, source, snapshot: null });
  // Count learners separately from attempts. Retakes cannot satisfy the disclosure minimum.
  const inventory = await db
    .prepare(`SELECT d.logical_id id,d.href,count(DISTINCT CASE WHEN e.actor_kind='student-learner' THEN e.actor_id END) learners
 FROM delivery_artifacts d LEFT JOIN attempt_result_items i ON i.item_id=d.logical_id AND i.attempt_result_id IN
 (SELECT id FROM attempt_results WHERE assignment_id=? AND assessment_version_id=? AND status IN ('complete','rescored')
 AND NOT EXISTS (SELECT 1 FROM json_each(test_outcome_variables_json) WHERE json_extract(value,'$.identifier')='HARBOR_SEQUENCE_TARGET'))
 LEFT JOIN attempt_results r ON r.id=i.attempt_result_id LEFT JOIN attempt_entries e ON e.id=r.attempt_id
 WHERE d.assessment_version_id=? AND d.artifact_type='item' GROUP BY d.logical_id,d.href`)
    .bind(source.assignment, source.version, source.version)
    .all<{ id: string; href: string; learners: number }>();
  const byId = new Map(inventory.results.map((r) => [r.id, r]));
  const items = review.items.map((item) => {
    const { itemId, original, current } = item.analysis;
    const resource = byId.get(itemId);
    const event = item.history.at(-1);
    const decision = event?.command.type === "decision" ? event.command.nextUse : null;
    const visible =
      resource &&
      resource.learners >= source.minimum &&
      [original, current].every((s) =>
        [s.scored, s.sampleSize].every((n) => n === 0 || n >= source.minimum),
      );
    return {
      itemId,
      href: resource?.href ?? null,
      decision,
      event: decision && event ? event.id : null,
      correction: item.activeCorrection?.action ?? null,
      statistics: visible ? { original: stats(original), current: stats(current) } : null,
    };
  });
  return json({
    schema,
    source,
    snapshot: {
      id: review.completed.id,
      finished: review.completed.createdAt,
      attempts: items.every((x) => x.statistics) ? review.attemptCount : null,
      items,
    },
  });
}
