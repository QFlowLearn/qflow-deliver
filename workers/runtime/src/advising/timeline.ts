import {
  competencyKey,
  type Observation,
  type Person,
  type StudentCase,
  type Points,
  type Plan,
} from "@harbor/attempt-protocol";
import { sum as decimalSum } from "../results/standard";
import { evidenceCatalog } from "../routes/instructor/services/competency-evidence";

import { released, advisorPlan } from "./released";
interface Source {
  learner: string;
  assignment: string;
  requirement: string;
  title: string;
  expected: string;
  result: string | null;
  submitted: string;
  revision: number;
  decision: string | null;
  released: string | null;
  earned: number | null;
  possible: number | null;
  excluded: number;
}
interface Item {
  result: string;
  item: string;
  earned: number | null;
  possible: number | null;
}

// Require both current program enrollment and a course target. A published
// makeup inherits its original requirement, only for its named participants.
const sources = `WITH eligible AS (
 SELECT ac.assignment,ac.expected,m.learner_id learner
 FROM effective_advising_courses ac JOIN section_memberships m ON m.section_id=ac.program
 JOIN assignments a ON a.id=ac.assignment JOIN assessments t ON t.id=a.assessment_id
 WHERE ac.program=?1 AND t.tenant_id=?2 AND m.status='active' AND m.role IN ('learner','student')
 AND NOT EXISTS(SELECT 1 FROM exam_schedules WHERE assignment_id=a.id AND original_id IS NOT NULL)
 AND (EXISTS(SELECT 1 FROM assignment_learner_targets WHERE assignment_id=a.id AND learner_id=m.learner_id)
 OR EXISTS(SELECT 1 FROM assignment_section_targets x JOIN section_memberships y ON y.section_id=x.section_id
 JOIN sections s ON s.id=y.section_id WHERE x.assignment_id=a.id AND y.learner_id=m.learner_id
 AND s.tenant_id=?2 AND y.role IN ('learner','student') AND y.status='active'))
), seats AS (
 SELECT *,assignment requirement FROM eligible
 UNION ALL SELECT s.assignment_id,e.expected,e.learner,e.assignment FROM eligible e
 JOIN exam_schedules s ON s.original_id=e.assignment, json_each(s.published,'$.seats') j WHERE j.key=e.learner
), scores AS (
 SELECT r.*,e.actor_id FROM attempt_results r JOIN attempt_entries e ON e.id=r.attempt_id
 JOIN result_finalizations f ON f.id=r.result_finalization_id AND f.status='complete'
 WHERE e.actor_kind='student-learner' AND r.status IN ('complete','rescored')
 AND NOT EXISTS(SELECT 1 FROM manual_score_entries WHERE attempt_result_id=r.id AND status!='released')
)
SELECT s.*,a.title,r.id result,r.submitted_at submitted,r.total_score earned,r.max_score possible,
 COALESCE((SELECT MAX(revision_number) FROM result_score_revisions WHERE attempt_result_id=r.id),0) revision,
 d.snapshot decision,d.released_at released,
 EXISTS(SELECT 1 FROM json_each(r.test_outcome_variables_json) WHERE json_extract(value,'$.identifier')='HARBOR_SEQUENCE_TARGET') excluded
 FROM seats s JOIN assignments a ON a.id=s.assignment JOIN assessments t ON t.id=a.assessment_id AND t.tenant_id=?2
 LEFT JOIN scores r ON r.assignment_id=s.assignment AND r.actor_id=s.learner AND r.assessment_version_id=a.assessment_version_id
 LEFT JOIN standard_releases d ON d.rowid=(SELECT rowid FROM standard_releases WHERE result_id=r.id ORDER BY released_at DESC,rowid DESC LIMIT 1)
 ORDER BY s.learner,s.requirement,s.assignment!=s.requirement,r.submitted_at,r.id`;

export async function programEvidence(
  db: D1Database,
  tenant: string,
  program: string,
  policy: "first" | "latest" | "best" = "latest",
  selection?: string[],
  scores: "current" | "original" = "current",
  existing?: Awaited<ReturnType<typeof evidenceCatalog>>,
) {
  const roster = await db
    .prepare(`SELECT l.id,l.display_name name FROM harbor_learners l JOIN section_memberships m ON m.learner_id=l.id
 WHERE m.section_id=? AND m.status='active' AND m.role IN ('learner','student') AND l.tenant_id=? ORDER BY name,l.id`)
    .bind(program, tenant)
    .all<Person>();
  const students = new Map<string, StudentCase>();
  for (const p of roster.results)
    students.set(p.id, {
      ...p,
      history: [],
      reasons: [],
      plans: [],
      timeline: [],
      status: "Monitoring",
    });
  const included = selection && new Set(selection);
  const rows = (await db.prepare(sources).bind(program, tenant).all<Source>()).results.filter(
    (r) => !included || included.has(r.requirement),
  );
  const { catalog, inventories } =
    existing ?? (await evidenceCatalog(db, tenant, [...new Set(rows.map((r) => r.assignment))]));
  const skills = new Map<string, string>();
  const versions = new Map(catalog.assignments.map((a) => [a.id, a.version]));
  for (const a of catalog.assignments)
    for (const c of a.competencies)
      skills.set(
        competencyKey(c),
        [c.label, c.provider, c.id, c.version, c.uri].filter(Boolean).join(" · "),
      );

  const resultIds = rows.flatMap((r) => (r.result && !r.excluded ? [r.result] : []));
  const items = new Map<string, Item[]>();
  const detail = await db
    .prepare(`SELECT attempt_result_id result,item_id item,
 CASE WHEN ?1='original' AND (base_max_score IS NOT NULL OR score_amended=1) THEN base_score ELSE score END earned,
 CASE WHEN ?1='original' AND (base_max_score IS NOT NULL OR score_amended=1) THEN base_max_score ELSE max_score END possible FROM attempt_result_items
 WHERE attempt_result_id IN (SELECT value FROM json_each(?)) ORDER BY attempt_result_id,item_id`)
    .bind(scores, JSON.stringify(resultIds))
    .all<Item>();
  for (const i of detail.results) {
    let list = items.get(i.result);
    if (!list) items.set(i.result, (list = []));
    list.push(i);
  }
  const latest = new Map<string, Observation>();
  const observations = new Map<Source, Observation>();
  for (const r of rows) {
    const student = students.get(r.learner);
    if (!student) continue;
    const makeup = r.assignment !== r.requirement;
    if (!r.result && (makeup || r.expected > new Date().toISOString().slice(0, 10))) continue;
    const point: Observation = {
      assignment: r.assignment,
      title: r.title,
      makeup,
      date: r.submitted ?? r.expected,
      status: "Missing",
      skills: {},
    };
    student.timeline.push(point);
    observations.set(r, point);
    const key = JSON.stringify([r.learner, r.requirement]);
    if (r.result) {
      point.result = r.result;
      point.revision = r.revision;
      if (scores === "original" && !r.excluded) {
        const graded = (items.get(r.result) ?? []).filter(
          (i) => i.earned !== null && i.possible !== null && i.possible > 0,
        );
        r.earned = Number(decimalSum(graded.map((i) => i.earned!)));
        r.possible = Number(decimalSum(graded.map((i) => i.possible!)));
      }
      if (r.excluded || r.possible === 0) {
        point.status = "Excluded";
        continue;
      }
      if (r.decision) {
        const decision = JSON.parse(r.decision);
        if (decision.revision === r.revision) {
          point.decision = decision;
          point.released = r.released!;
        }
      }
      const inventory = inventories.get(versions.get(r.assignment)!);
      let count = 0;
      for (const i of items.get(r.result) ?? []) {
        if (i.earned === null || i.possible === null || i.possible <= 0) continue;
        count++;
        for (const skill of new Set(inventory?.get(i.item)?.map(competencyKey))) {
          const p: Points = (point.skills[skill] ??= { earned: 0, possible: 0, items: 0 });
          p.earned = Number(decimalSum([p.earned, i.earned]));
          p.possible = Number(decimalSum([p.possible, i.possible]));
          p.items++;
        }
      }
      if (r.earned !== null && r.possible !== null && r.possible > 0) {
        point.total = { earned: r.earned, possible: r.possible, items: count };
        point.status = count ? "Released" : "Insufficient";
      } else point.status = "Insufficient";
    }
    const prior = latest.get(key);
    if (point.status === "Insufficient" && prior?.status === "Released") continue;
    if (
      prior?.status === "Released" &&
      prior.makeup === point.makeup &&
      (policy === "first" ||
        (policy === "best" &&
          prior.total &&
          point.total &&
          prior.total.earned * point.total.possible > point.total.earned * prior.total.possible))
    ) {
      point.status = "Superseded";
      continue;
    }
    if (prior) prior.status = "Superseded";
    latest.set(key, point);
  }
  for (const s of students.values()) s.timeline.sort((a, b) => a.date.localeCompare(b.date));
  return { students, skills, rows, observations };
}
export async function timeline(
  db: D1Database,
  tenant: string,
  program: string,
  now = new Date().toISOString(),
) {
  const { students, skills } = await programEvidence(db, tenant, program);
  const plans = await db
    .prepare(
      "SELECT learner,id,title,url,due,verified FROM advising_plans p WHERE program=? AND NOT EXISTS(SELECT 1 FROM advising_plan_links l WHERE l.program=p.program AND l.learner=p.learner AND l.plan=p.id) ORDER BY due,id",
    )
    .bind(program)
    .all<Plan & { learner: string }>();
  for (const { learner, ...plan } of plans.results) students.get(learner)?.plans.push(plan);
  const tasks = await released(db, tenant, { program }, now);
  for (const task of tasks) students.get(task.learner)?.plans.push(advisorPlan(task));
  return { students, skills, tasks };
}
