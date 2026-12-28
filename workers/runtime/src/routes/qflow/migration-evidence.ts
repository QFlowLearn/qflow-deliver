import { LaunchRequestError } from "../../launch/create-preview-attempt";
import { sha256Hex } from "../../publish/digest";
import { readReleasedAnswerFeedback } from "../student/answer-feedback";
import { loadAttemptContentContext } from "../student/content";
import type { SafeProjectedContentNode } from "@longsightgroup/qti3-player";

function words(node: SafeProjectedContentNode): string {
  return node.kind === "text" ? node.text : node.children.map(words).join(" ");
}

// Never accept an assigned sitting, a compatibility score or a caller-supplied result.
export async function migrationEvidence(
  env: Parameters<typeof readReleasedAnswerFeedback>[0],
  body: Record<string, unknown>,
) {
  const { attempt, version, digest, qflowTenantId, assessment } = body;
  if (
    ![attempt, version, digest, qflowTenantId, assessment].every(
      (v) => typeof v === "string" && v.length > 0 && v.length <= 255,
    )
  )
    throw new LaunchRequestError(400, "Provide a published practice reference.");
  const db = env.HARBOR_DB;
  const row = await db
    .prepare(`SELECT r.id,r.total_score total,r.max_score maximum,r.submitted_at submitted
 FROM attempt_entries e JOIN attempt_results r ON r.attempt_id=e.id AND r.assessment_version_id=e.assessment_version_id
 JOIN result_finalizations f ON f.id=r.result_finalization_id AND f.status='complete'
 JOIN qflow_publish_requests p ON p.assessment_version_id=e.assessment_version_id
 JOIN qflow_tenant_links l ON l.tenant_id=p.tenant_id AND l.qflow_tenant_id=p.qflow_tenant_id
 WHERE e.id=? AND e.assessment_version_id=? AND e.launch_mode='preview' AND e.assignment_id IS NULL
 AND r.summary_source='authoritative-qti-snapshot' AND r.status IN ('complete','rescored')
 AND p.package_sha256=? AND p.qflow_tenant_id=? AND p.qflow_assessment_id=? AND p.status='published'
 AND l.status='active' AND l.effective_at<=?6 AND (l.expires_at IS NULL OR l.expires_at>?6)
 AND NOT EXISTS(SELECT 1 FROM manual_score_entries WHERE attempt_result_id=r.id AND status!='released')`)
    .bind(attempt, version, digest, qflowTenantId, assessment, new Date().toISOString())
    .first<{ id: string; total: number; maximum: number; submitted: string }>();
  if (!row) throw new LaunchRequestError(404, "Completed preview unavailable.");
  const context = await loadAttemptContentContext({
    db,
    bucket: env.CONTENT_BUCKET,
    attemptId: String(attempt),
  });
  const feedback = await readReleasedAnswerFeedback(env, context);
  if (feedback.status === "pending")
    throw new LaunchRequestError(409, "Feedback is still pending.");
  const rows = await db
    .prepare(
      "SELECT item_id id,item_position position,answered,score,max_score maximum FROM attempt_result_items WHERE attempt_result_id=? ORDER BY item_position",
    )
    .bind(row.id)
    .all<{ id: string; position: number; answered: number; score: number; maximum: number }>();
  const items = await Promise.all(
    rows.results.map(async (r) => {
      const explanations = feedback.items.filter((i) => i.itemId === r.id);
      const text = explanations
        .map((i) => i.content.map(words).join(""))
        .join(" ")
        .trim()
        .replace(/\s+/g, " ");
      return {
        position: r.position + 1,
        href: context.manifest.items[r.id]?.href,
        answered: !!r.answered,
        score: r.score,
        maximum: r.maximum,
        explanation: explanations.length ? await sha256Hex(new TextEncoder().encode(text)) : null,
      };
    }),
  );
  return Response.json(
    {
      schema: "qflow.migration.v1",
      attempt,
      version,
      digest,
      assessment,
      total: row.total,
      maximum: row.maximum,
      submitted: row.submitted,
      items,
    },
    { headers: { "cache-control": "private, no-store" } },
  );
}
