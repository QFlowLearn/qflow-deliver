import type { FollowUpPlan, Activity, Decision } from "@harbor/attempt-protocol";
import { PublishInputError } from "../publish/publish-errors";
import { readStandard } from "./standard";

export async function validateFollowUp(
  db: D1Database,
  tenant: string,
  version: string,
  raw: unknown,
) {
  if (raw === undefined) return;
  const p = raw as FollowUpPlan;
  const policy = await readStandard(db, version);
  function requireValid(ok: unknown): asserts ok {
    if (!ok) throw new PublishInputError(400, "Invalid follow-up or incompatible reassessment.");
  }
  requireValid(
    policy &&
      p?.version === 1 &&
      p.edition === policy.edition &&
      p.approved &&
      p.reviewer &&
      Array.isArray(p.tasks) &&
      p.tasks.length,
  );
  const used = new Set<number>();
  for (const t of p.tasks) {
    const a = t?.activity;
    requireValid(
      a && Number.isInteger(t.index) && policy.rules[t.index] && !used.has(t.index) && t.scope,
    );
    used.add(t.index);
    requireValid(
      [a.title, a.action, a.contact, a.why, a.verifier, a.criteria, a.retry, a.resource].every(
        (x) => typeof x === "string" && x.trim() && x.length <= 1000,
      ) &&
        Number.isInteger(a.days) &&
        a.days >= 1 &&
        a.days <= 365,
    );
    if (/^[a-z][a-z0-9+.-]*:\S|^\//i.test(a.resource)) {
      requireValid(/^https:\/\//i.test(a.resource) && URL.canParse(a.resource));
      const resource = new URL(a.resource);
      requireValid(
        !resource.username &&
          !resource.password &&
          !/\/(api|items|uploads|assessments)\//i.test(resource.pathname),
      );
    }
    if (a.check !== undefined) {
      requireValid(
        typeof a.check === "string" &&
          a.check !== version &&
          (await db
            .prepare(
              "SELECT 1 FROM qflow_publish_requests WHERE tenant_id=? AND assessment_version_id=? AND json_extract(payload_json,'$.followUp') IS NULL",
            )
            .bind(tenant, a.check)
            .first()) &&
          (await readStandard(db, a.check)),
      );
    }
  }
}

export async function readPlan(db: D1Database, version: string, id: string) {
  const policy = await readStandard(db, version, id);
  if (!policy) return;
  const raw = await db
    .prepare(`SELECT json_extract(payload_json,'$.followUp') AS plan FROM qflow_publish_requests
 WHERE assessment_id=(SELECT assessment_id FROM assessment_versions WHERE id=?) AND json_extract(payload_json,'$.followUp.edition')=? ORDER BY created_at DESC LIMIT 1`)
    .bind(version, policy.edition)
    .first<string>("plan");
  if (raw) return JSON.parse(raw) as FollowUpPlan;
}
export function proposed(plan: FollowUpPlan | undefined, d: Decision | undefined) {
  const grouped = new Map<string, { task: Activity; indices: number[] }>();
  if (!plan || !d || d.edition !== plan.edition || d.state !== "Below") return [];
  for (const { index, activity } of plan.tasks) {
    if (d.requirements[index]?.state !== "Below") continue;
    const key = JSON.stringify(activity, Object.keys(activity).sort());
    const group = grouped.get(key) ?? { task: activity, indices: [] as number[] };
    group.indices.push(index);
    grouped.set(key, group);
  }
  return [...grouped.values()];
}
export async function revision(task: Activity) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(task, Object.keys(task).sort())),
  );
  return [...new Uint8Array(hash)].map((n) => n.toString(16).padStart(2, "0")).join("");
}
