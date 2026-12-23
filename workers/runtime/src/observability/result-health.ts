import { RESULT_OVERDUE_MS } from "@harbor/attempt-protocol";

interface ProcessingCounts {
  failed: number;
  overdue: number;
  oldestPending: string | null;
}

export async function readProcessingHealth(db: D1Database, now: number) {
  const cutoff = new Date(now - RESULT_OVERDUE_MS).toISOString();
  const [scores, exports] = await db.batch<ProcessingCounts>([
    db
      .prepare(`SELECT COUNT(*) FILTER (WHERE status = 'failed') AS failed,
       COUNT(*) FILTER (WHERE status = 'pending' AND submitted_at <= ?) AS overdue,
       MIN(submitted_at) FILTER (WHERE status = 'pending') AS oldestPending
       FROM result_finalizations WHERE status IN ('failed', 'pending')`)
      .bind(cutoff),
    db
      .prepare(`SELECT COUNT(*) FILTER (WHERE status = 'failed') AS failed,
       COUNT(*) FILTER (WHERE status = 'pending' AND updated_at <= ?) AS overdue,
       MIN(updated_at) FILTER (WHERE status = 'pending') AS oldestPending
       FROM result_exports e WHERE status IN ('failed', 'pending')
       AND e.id = (SELECT id FROM result_exports WHERE result_finalization_id = e.result_finalization_id
         ORDER BY created_at DESC, rowid DESC LIMIT 1)`)
      .bind(cutoff),
  ]);
  const finalization = scores.results[0];
  const latestExport = exports.results[0];
  return {
    finalization,
    latestExport,
    alert:
      finalization.failed + finalization.overdue + latestExport.failed + latestExport.overdue > 0,
  };
}

// The scheduled Worker can see all tenants. Emit only aggregate counts and timestamps.
export async function reportProcessingHealth(db: D1Database, now: number) {
  const health = await readProcessingHealth(db, now);
  const event = JSON.stringify({ event: "result-processing-health", ...health });
  if (health.alert) console.error(event);
  else console.log(event);
}
