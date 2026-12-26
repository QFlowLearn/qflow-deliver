import type { DeliveryManifest } from "@harbor/content-model";
import type { IntegrityActivity, IntegrityEvidence, IntegrityDesk } from "@harbor/attempt-protocol";
import { selectedChoice } from "../results/score-amendment-options";
import { compare, frequencies, receiptBursts, type Placement } from "./compare";
import { reject } from "../institution/catalog";
import type { Env } from "../env";

export async function submissions(db: D1Database, tenant: string, assignment: string) {
  return (
    await db
      .prepare(`SELECT a.id,a.actor_id learner,a.assignment_id assignment,x.title,coalesce(l.display_name,a.actor_display_name,a.id) name,
 r.submitted_at submitted,count(i.id) items,
 sum(CASE WHEN i.answered=1 AND i.score IN (0,i.max_score) AND i.max_score>0 AND m.item_type='qti-choice-interaction' AND i.score_amended=0 THEN 1 ELSE 0 END) eligible
 FROM attempt_entries a JOIN assignments x ON a.assignment_id=x.id JOIN assessments t ON t.id=x.assessment_id
 JOIN attempt_results r ON r.attempt_id=a.id LEFT JOIN attempt_result_items i ON i.attempt_result_id=r.id
 LEFT JOIN assessment_item_metadata m ON m.assessment_version_id=a.assessment_version_id AND m.item_id=i.item_id
 LEFT JOIN harbor_learners l ON l.id=a.actor_id
 WHERE t.tenant_id=? AND a.actor_kind='student-learner' AND (a.assignment_id=?2 OR a.assessment_version_id IN (
 SELECT d.assessment_version_id FROM delivery_artifacts d WHERE d.artifact_type='item' AND d.sha256 IN
 (SELECT origin.sha256 FROM delivery_artifacts origin JOIN assignments x ON x.assessment_version_id=origin.assessment_version_id WHERE x.id=?2 AND origin.artifact_type='item')))
 GROUP BY a.id ORDER BY r.submitted_at DESC,a.id`)
      .bind(tenant, assignment)
      .all<IntegrityDesk["attempts"][number]>()
  ).results;
}
interface ResponseRow {
  attempt: string;
  item: string;
  version: string;
  revision: string | null;
  position: number | null;
  interaction: string | null;
  answered: number;
  response_variables_json: string;
  score: number | null;
  maximum: number | null;
  action: string | null;
  source: string;
  pilot: number;
}
function placement(r: ResponseRow, manifest: DeliveryManifest | undefined): Placement {
  const item = manifest?.items[r.item];
  const group = manifest?.questionGroups?.find((g) => g.members.includes(r.item));
  const assets = item?.assetIds.map((id) => manifest?.assets[id]?.sha256);
  const revision =
    r.revision && assets && !assets.some((v) => !v)
      ? [r.revision, ...assets].join(":")
      : "unknown:" + r.attempt + ":" + r.item;
  let issue = "",
    choice = null;
  if (!item || !r.revision || r.position === null || revision.startsWith("unknown:"))
    issue = "Revision or position unavailable";
  else if (r.action === "exclude-from-score") issue = "Excluded";
  else if (r.action) issue = r.action.includes("response") ? "Changed key" : "Adjusted credit";
  else if (r.pilot || r.maximum === 0) issue = "Pilot or unscored";
  else if (
    r.interaction !== "qti-choice-interaction" ||
    item.adaptive ||
    manifest?.testSequence ||
    r.source !== "authoritative-qti-snapshot"
  )
    issue = "Incompatible evidence";
  else if (r.answered && (r.score === null || r.maximum === null)) issue = "Ungraded";
  else if (r.answered && r.score !== 0 && r.score !== r.maximum) issue = "Partial credit";
  if (!issue)
    try {
      choice = selectedChoice(r);
    } catch {
      issue = "Incompatible response";
    }
  return {
    revision,
    position: (r.position ?? -1) + 1,
    group: group ? group.id + " v" + group.revision : "",
    choice,
    correct: r.score === r.maximum,
    issue,
  };
}
export async function evidence(
  env: Env,
  tenant: string,
  id: string,
  attempts: IntegrityDesk["attempts"],
  first: string | null,
  second: string | null,
  source: string,
  reference: string,
  opened: string,
): Promise<IntegrityEvidence> {
  const db = env.HARBOR_DB;
  const chosen = [first, second].filter((v): v is string => !!v);
  const a = attempts.find((r) => r.id === first),
    b = attempts.find((r) => r.id === second);
  if ((first && a?.assignment !== id) || (second && (!first || first === second || !b)))
    reject("Select distinct submissions in scope.");
  const ids = JSON.stringify(chosen),
    scope = JSON.stringify([...new Set([id, b?.assignment ?? id])]);
  const forms = (
    await db
      .prepare(
        `SELECT DISTINCT v.id,v.manifest_object_key path FROM assessment_versions v JOIN assignments x ON x.assessment_version_id=v.id WHERE x.id IN (SELECT value FROM json_each(?)) ORDER BY v.id`,
      )
      .bind(scope)
      .all<{ id: string; path: string }>()
  ).results;
  const manifests = new Map<string, DeliveryManifest>();
  for (const form of forms) {
    const file = await env.CONTENT_BUCKET.get(form.path);
    const manifest = await file?.json<DeliveryManifest>();
    if (manifest?.assessmentVersionId === form.id && manifest.tenantId === tenant)
      manifests.set(form.id, manifest);
  }
  const population = attempts.filter((r) => r.assignment === id || r.assignment === b?.assignment);
  const cohort = new Map<string, Placement[]>();
  if (first && second) {
    // Do not load answer text or unscored student work into a case record.
    const rows = await db
      .prepare(`SELECT a.id attempt,a.assessment_version_id version,i.item_id item,i.item_position position,m.item_type interaction,
 d.sha256 revision,json_extract(m.metadata_json,'$.pilot') pilot,i.answered,
 CASE WHEN m.item_type='qti-choice-interaction' THEN i.response_variables_json ELSE '[]' END response_variables_json,
 i.score,i.max_score maximum,r.summary_source source,s.action
 FROM attempt_entries a JOIN attempt_results r ON r.attempt_id=a.id AND r.assessment_version_id=a.assessment_version_id
 JOIN attempt_result_items i ON i.attempt_result_id=r.id
 LEFT JOIN assessment_item_metadata m ON m.assessment_version_id=r.assessment_version_id AND m.item_id=i.item_id
 LEFT JOIN delivery_artifacts d ON d.assessment_version_id=r.assessment_version_id AND d.logical_id=i.item_id AND d.artifact_type='item'
 LEFT JOIN score_amendments s ON s.assignment_id=a.assignment_id AND s.item_id=i.item_id AND s.assessment_version_id=r.assessment_version_id AND s.status='active'
 WHERE a.assignment_id IN (SELECT value FROM json_each(?)) AND a.actor_kind='student-learner' ORDER BY a.id,i.item_position,i.item_id`)
      .bind(scope)
      .all<ResponseRow>();
    for (const r of rows.results) {
      const list = cohort.get(r.attempt) ?? [];
      list.push(placement(r, manifests.get(r.version)));
      cohort.set(r.attempt, list);
    }
  }
  const comparison =
    second && first
      ? compare(
          cohort.get(first) ?? [],
          cohort.get(second) ?? [],
          frequencies([...cohort.values()]),
        )
      : null;
  // Future exams cannot explain prior activity or invalidate a disclosure.
  const cutoff =
    [a?.submitted, b?.submitted]
      .filter((v): v is string => !!v)
      .sort()
      .at(-1) ?? opened;
  const exposure = (
    await db
      .prepare(`SELECT x.title||CASE WHEN sch.original_id IS NOT NULL THEN ' · Makeup' ELSE '' END||' · '||x.id form,count(distinct d.sha256) shared FROM assignments x JOIN assessments t ON t.id=x.assessment_id
 LEFT JOIN exam_schedules sch ON sch.assignment_id=x.id JOIN delivery_artifacts d ON d.assessment_version_id=x.assessment_version_id AND d.artifact_type='item'
 WHERE t.tenant_id=? AND julianday(x.created_at)<=julianday(?) AND d.sha256 IN (SELECT d.sha256 FROM delivery_artifacts d JOIN assignments x ON x.assessment_version_id=d.assessment_version_id WHERE x.id=? AND d.artifact_type='item')
 GROUP BY x.id ORDER BY x.id`)
      .bind(tenant, cutoff, id)
      .all<{ form: string; shared: number }>()
  ).results;
  const timeline = (
    await db
      .prepare(`SELECT coalesce(client_timestamp,server_timestamp) at,event_type||' · '||outcome||
 CASE WHEN event_type='timing.policy.created' THEN coalesce(' · effective deadline '||json_extract(payload_json,'$.effectiveLimits.softCloseAt'),'')
 WHEN item_id IS NOT NULL THEN ' · '||item_id ELSE '' END event,attempt_id subject,server_timestamp received
 FROM attempt_evidence_events WHERE attempt_id IN (SELECT value FROM json_each(?1)) AND (event_type IN ('response.changed','submit.requested','item.presented') OR event_type LIKE 'timing.%' OR event_type LIKE '%transfer%' OR event_type LIKE '%reconnect%')
 UNION ALL SELECT at,action||' · '||outcome||coalesce(' · deadline '||deadline,''),attempt_id,NULL FROM exam_interventions WHERE attempt_id IN (SELECT value FROM json_each(?1))
 UNION ALL SELECT opened,'Incident · '||category,room,NULL FROM exam_incidents WHERE assignment_id IN (SELECT value FROM json_each(?2))
 UNION ALL SELECT created_at,'Exam review #'||id,assignment_id,NULL FROM exam_review_events WHERE assignment_id IN (SELECT value FROM json_each(?2))
 UNION ALL SELECT created_at,'Start · '||coalesce(json_extract(delivery_policy_snapshot,'$.timeLimitSeconds')||' seconds','duration unavailable'),id,NULL FROM attempt_entries WHERE id IN (SELECT value FROM json_each(?1))
 ORDER BY 1,2,3`)
      .bind(ids, scope)
      .all<IntegrityActivity>()
  ).results;
  const replay = await db
    .prepare(
      `SELECT min(server_timestamp) at,'Queued work replayed · '||count(*)||' events' event,attempt_id subject FROM attempt_evidence_events WHERE attempt_id IN (SELECT value FROM json_each(?1)) AND EXISTS (SELECT 1 FROM json_each(flags_json,'$.syncSignals') WHERE value='replayed') GROUP BY attempt_id,substr(server_timestamp,1,16)`,
    )
    .bind(ids)
    .all<IntegrityActivity>();
  timeline.push(...replay.results);
  timeline.sort((a, b) => a.at.localeCompare(b.at));
  const corrections = (
    await db
      .prepare(
        `SELECT id||' · '||item_id||' · '||action||' · '||status||' · '||updated_at entry FROM score_amendments WHERE assignment_id IN (SELECT value FROM json_each(?)) ORDER BY id`,
      )
      .bind(scope)
      .all<{ entry: string }>()
  ).results.map((r) => r.entry);
  const provider = (
    await db
      .prepare(
        `SELECT id||' · '||warnings||' warnings · '||state||' · '||coalesce(conclusion,'Pending')||' · '||coalesce(disposition,'Unresolved')||coalesce(' · '||reviewed,'') entry FROM proctor_sessions WHERE tenant=? AND assignment IN (SELECT value FROM json_each(?)) AND (attempt IN (SELECT value FROM json_each(?)) OR incident=?) ORDER BY id`,
      )
      .bind(tenant, scope, ids, source === "Incident" ? reference : "")
      .all<{ entry: string }>()
  ).results.map((r) => r.entry);
  return {
    method: "Exact item and media digests · v1",
    attempts: chosen,
    forms: forms.map((f) => f.id),
    comparison,
    population: population.length,
    timeline,
    corrections,
    provider,
    exposure,
    bursts: receiptBursts(population.map((r) => r.submitted)),
  };
}
