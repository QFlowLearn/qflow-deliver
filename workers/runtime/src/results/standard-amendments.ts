import { decisionImpact, type Decision, type DecisionChange } from "@harbor/attempt-protocol";
import { LaunchRequestError } from "../launch/create-preview-attempt";
import { evaluate, readStandard, recordDecision } from "./standard";

// Only the latest signed publication of the same Author exam is eligible.
// A different form (including changed mappings) needs a new administration.
export async function amendmentPlan(db: D1Database, id: string) {
  const row = await db
    .prepare(`SELECT a.assessment_version_id original, m.latest_assessment_version_id target
 FROM assignments a JOIN qflow_publish_requests p ON a.assessment_version_id=p.assessment_version_id
 JOIN qflow_assessment_mappings m ON m.tenant_id=p.tenant_id AND m.qflow_tenant_id=p.qflow_tenant_id AND m.qflow_assessment_id=p.qflow_assessment_id
 JOIN qflow_tenant_links l ON l.qflow_tenant_id=p.qflow_tenant_id AND l.tenant_id=p.tenant_id AND l.status='active' AND datetime(l.effective_at)<=datetime('now') AND (l.expires_at IS NULL OR datetime(l.expires_at)>datetime('now'))
 WHERE a.id=?`)
    .bind(id)
    .first<{ original: string; target: string }>();
  if (!row) return;
  const current = await readStandard(db, row.original, id),
    next = await readStandard(db, row.target);
  if (!current?.form || next?.form !== current.form || current.edition === next.edition) return;
  const rows = await db
    .prepare(`SELECT r.id,i.item_id,i.score,i.max_score,
 (SELECT d.snapshot FROM standard_decisions d WHERE d.result_id=r.id ORDER BY d.rowid DESC LIMIT 1) prior
 FROM attempt_results r JOIN attempt_result_items i ON r.id=i.attempt_result_id
 WHERE r.assignment_id=? AND r.assessment_version_id=? AND r.status IN ('complete','rescored')`)
    .bind(id, row.original)
    .all<{
      id: string;
      item_id: string;
      score: number | null;
      max_score: number | null;
      prior: string;
    }>();
  const results = new Map<string, typeof rows.results>();
  for (const item of rows.results) {
    const items = results.get(item.id) ?? [];
    items.push(item);
    results.set(item.id, items);
  }
  const changes = new Map<string, DecisionChange>();
  for (const [result, items] of results) {
    const before: Decision = JSON.parse(items[0].prior);
    if (!before || before.edition !== current.edition)
      throw new LaunchRequestError(409, "Review missing standard decisions.");
    changes.set(result, { before, after: evaluate(next, items, before.revision) });
  }
  const describe = (d: typeof current) =>
    d.rules
      .map((r) => r.label + " " + r.value + (r.unit === "percent" ? "%" : " points"))
      .join(", ");
  const preview = {
    edition: next.edition,
    previous: current.edition,
    from: describe(current),
    to: describe(next),
    impact: decisionImpact([...changes.values()]),
    attempts: changes.size,
  };
  return { preview, changes, next };
}
export async function approveAmendment(
  db: D1Database,
  id: string,
  actor: string,
  body: Record<string, unknown>,
) {
  const plan = await amendmentPlan(db, id);
  if (
    !plan ||
    body.edition !== plan.preview.edition ||
    body.previous !== plan.preview.previous ||
    body.impact !== plan.preview.impact
  )
    throw new LaunchRequestError(409, "Preview the current approved edition first.");
  if (typeof body.reason !== "string" || !body.reason.trim() || body.reason.length > 2000)
    throw new LaunchRequestError(400, "Record the reason for applying the new standard.");
  const at = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        "INSERT INTO standard_amendments(assignment_id,approved_at,actor,reason,policy,preview) VALUES(?,?,?,?,?,?)",
      )
      .bind(
        id,
        at,
        actor,
        body.reason.trim(),
        JSON.stringify(plan.next),
        JSON.stringify(plan.preview),
      ),
    ...[...plan.changes].map(([result, c]) => recordDecision(db, result, c.after, at)),
  ]);
}
