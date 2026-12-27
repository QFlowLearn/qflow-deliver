import {
  competencyKey,
  researchVersion,
  type AnnualFilter,
  type ResearchReport,
  type ResearchItem,
  type ResearchActivity,
} from "@harbor/attempt-protocol";
import { digest, review, type Population } from "../routes/instructor/services/annual";
import { itemStatistics } from "../routes/instructor/services/item-statistics";

type Source = Parameters<typeof review>[2];
type Row = {
  assignment: string;
  version: string;
  question: string | null;
  item_id: string;
  attempt_result_id: string;
  score: number | null;
  max_score: number | null;
  base_score: null;
  base_max_score: null;
  choice: string | null;
};
type Submitted = {
  id: string;
  learner: string;
  manual: number;
  pending: number;
  hours: number | null;
};

async function activity(
  db: D1Database,
  p: Population,
  assignments: string[],
  min: number,
): Promise<ResearchActivity | null> {
  const targets = JSON.stringify([
    ...new Set(p.rows.map((r) => JSON.stringify([r.assignment, r.learner]))),
  ]);
  const rows = (
    await db
      .prepare(`WITH targets AS (SELECT json_extract(value,'$[0]') exam,json_extract(value,'$[1]') learner FROM json_each(?))
 SELECT r.id,e.actor_id learner,count(DISTINCT m.attempt_result_item_id) manual,
 (r.status='pending' OR count(CASE WHEN m.status!='released' THEN 1 END)>0) pending,
 24*(julianday(max(r.finalized_at,coalesce(max(m.released_at),r.finalized_at)))-julianday(r.submitted_at)) hours
 FROM targets t JOIN attempt_entries e ON e.assignment_id=t.exam AND e.actor_id=t.learner AND e.actor_kind='student-learner'
 JOIN attempt_results r ON r.attempt_id=e.id LEFT JOIN manual_score_entries m ON m.attempt_result_id=r.id
 WHERE r.status IN ('complete','rescored','pending') GROUP BY r.id`)
      .bind(targets)
      .all<Submitted>()
  ).results;
  const ids = [...new Set([...assignments, ...p.rows.map((r) => r.assignment)])];
  const group = await db
    .prepare(
      `SELECT count(distinct a.assessment_id) exams,sum(coalesce(json_array_length(s.published,'$.plan.rooms'),1)) sittings FROM assignments a LEFT JOIN exam_schedules s ON s.assignment_id=a.id WHERE a.id IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(ids))
    .first<{ exams: number; sittings: number }>();
  const small = (n: number) => n > 0 && n < min;
  const students = new Set(rows.map((r) => r.learner)).size;
  if (small(students) || small(p.members.size - students)) return null;
  const pending = rows.filter((r) => r.pending);
  const manual = rows.filter((r) => r.manual);
  const hide = (set: Submitted[]) =>
    small(new Set(set.map((r) => r.learner)).size) || small(rows.length - set.length);
  const times = rows.filter((r) => !r.pending && r.hours !== null && r.hours >= 0);
  return {
    exams: group!.exams,
    sittings: group!.sittings,
    students,
    submissions: rows.length,
    manual: hide(manual) ? null : manual.reduce((n, r) => n + r.manual, 0),
    pending: hide(pending) ? null : pending.length,
    hours:
      !times.length || hide(times) ? null : times.reduce((n, r) => n + r.hours!, 0) / times.length,
    excluded: small(p.excluded) ? null : p.excluded,
  };
}

async function history(
  db: D1Database,
  base: Source,
  p: Population,
  filter: AnnualFilter,
  seen: Set<string>,
) {
  const released = new Map(
    p.rows
      .filter((r) => r.result && !r.excluded && r.possible && r.possible > 0)
      .map((r) => [r.result!, r]),
  );
  const rows = (
    await db
      .prepare(`SELECT r.assignment_id assignment,r.assessment_version_id version,m.item_identifier question,i.item_id,i.attempt_result_id,
 CASE WHEN ?1='original' AND (i.score_amended OR i.base_max_score IS NOT NULL) THEN i.base_score ELSE i.score END score,
 CASE WHEN ?1='original' AND (i.score_amended OR i.base_max_score IS NOT NULL) THEN i.base_max_score ELSE i.max_score END max_score,
 NULL base_score,NULL base_max_score,
 CASE WHEN m.item_type='qti-choice-interaction' AND i.answered THEN nullif(trim(i.response_summary_text),'') END choice
 FROM attempt_result_items i JOIN attempt_results r ON r.id=i.attempt_result_id LEFT JOIN assessment_item_metadata m ON m.assessment_version_id=r.assessment_version_id AND m.item_id=i.item_id
 WHERE i.attempt_result_id IN (SELECT value FROM json_each(?2)) ORDER BY r.submitted_at,r.id,i.item_id`)
      .bind(filter.scores, JSON.stringify([...released.keys()]))
      .all<Row>()
  ).results;
  const forms = new Map<string, Row[]>(),
    groups = new Map<string, { sample: Row; exposure: string; observations: Row[] }>();
  for (const row of rows) {
    const source = released.get(row.attempt_result_id)!;
    const form = forms.get(row.attempt_result_id) ?? [];
    form.push(row);
    forms.set(row.attempt_result_id, form);
    const identity = JSON.stringify([source.learner, row.question || [row.version, row.item_id]]);
    const exposure =
      source.assignment !== source.requirement ? "Makeup" : seen.has(identity) ? "Repeat" : "First";
    seen.add(identity);
    const key = JSON.stringify([row.assignment, row.version, row.item_id, exposure]);
    const group = groups.get(key) ?? { sample: row, exposure, observations: [] };
    group.observations.push(row);
    groups.set(key, group);
  }
  const amendments = (
    await db
      .prepare(
        "SELECT assignment_id exam,assessment_version_id version,item_id item,action,status,created_at date FROM score_amendments WHERE assignment_id IN (SELECT value FROM json_each(?)) ORDER BY created_at,id",
      )
      .bind(JSON.stringify([...new Set(rows.map((r) => r.assignment))]))
      .all<{
        exam: string;
        version: string;
        item: string;
        action: string;
        status: string;
        date: string;
      }>()
  ).results;
  const result: ResearchItem[] = [];
  const min = base.catalog.minimum,
    small = (n: number) => n > 0 && n < min;
  const cache = new Map<string, ReturnType<typeof itemStatistics>>();
  for (const { sample: s, exposure, observations: obs } of groups.values()) {
    const ids = obs.map((o) => o.attempt_result_id),
      k = JSON.stringify(ids);
    const stats =
      cache.get(k) ??
      itemStatistics(
        ids.flatMap((id) => forms.get(id)!),
        "current",
      );
    cache.set(k, stats);
    const t = stats.get(s.item_id)!;
    const counts = new Map<string, number>();
    for (const o of obs) if (o.choice) counts.set(o.choice, (counts.get(o.choice) ?? 0) + 1);
    const frequencies = [...counts.values()].sort((a, b) => b - a);
    const distinct = (rows: Row[]) =>
      new Set(rows.map((r) => released.get(r.attempt_result_id)!.learner)).size;
    const scored = obs.filter((o) => o.score !== null && o.max_score !== null && o.max_score > 0);
    const hidden =
      distinct(obs) < min ||
      small(distinct(scored)) ||
      small(distinct(scored.filter((o) => o.score === o.max_score))) ||
      small(distinct(scored.filter((o) => o.score !== o.max_score))) ||
      small(obs.length - t.scored) ||
      small(t.sampleSize) ||
      small(t.scored - t.sampleSize);
    const distribution =
      !hidden &&
      counts.size &&
      obs.every((o) => o.choice) &&
      !frequencies.some(small) &&
      distinct(obs) === obs.length
        ? frequencies
        : null;

    result.push({
      assignment: s.assignment,
      version: s.version,
      placement: s.item_id,
      question: s.question || s.version + "/" + s.item_id,
      exposure,
      mapping: (base.inventories.get(s.version)?.get(s.item_id) ?? []).map(competencyKey).sort(),
      scored: hidden ? null : t.scored,
      difficulty: hidden ? null : t.correctFraction,
      discrimination: hidden ? null : t.pointBiserial,
      distribution,
      corrections: hidden
        ? []
        : amendments
            .filter(
              (m) => m.exam === s.assignment && m.version === s.version && m.item === s.item_id,
            )
            .map((m) => [m.date, m.action, m.status].join(" · ")),
      reason: hidden
        ? "Suppressed"
        : [t.unavailable, !distribution ? "Choice counts unavailable or withheld" : ""]
            .filter(Boolean)
            .join(" · "),
    });
  }
  // Withhold companion exposures for a placement with a protected subgroup.
  const blocked = new Set(result.filter((r) => r.reason === "Suppressed").map((r) => r.question));
  return result.filter((r) => !blocked.has(r.question));
}

export async function analyze(
  db: D1Database,
  tenant: string,
  base: Source,
  list: Parameters<typeof review>[3],
  filter: AnnualFilter,
  prior: ResearchReport | null,
  priorId: string | null,
) {
  const populations: Population[] = [];
  const report = await review(db, tenant, base, list, filter, populations);
  const items: ResearchItem[][] = [],
    activities: (ResearchActivity | null)[] = [],
    seen = new Set<string>(),
    warnings = new Set<string>(),
    changes: string[] = [];
  for (const [i, y] of report.years.entries()) {
    const p = populations[i],
      param = filter.periods[i],
      counts = y.rows[0].counts;
    if (!counts) {
      activities.push(null);
      items.push([]);
      warnings.add("Small group · period and related rows withheld");
      continue;
    }
    activities.push(await activity(db, p, param.assignments, report.minimum));
    const rows = await history(db, base, p, filter, seen);
    items.push(rows);
    if (i) {
      const first = filter.periods[0];
      if (first.threshold !== param.threshold || first.standard !== param.standard)
        warnings.add("Passing standard changed");
      if (first.skill !== param.skill) warnings.add("Objective or framework changed");
      if (counts.sufficient !== report.years[0].rows[0].counts?.sufficient)
        warnings.add("Eligible sample size changed");
      const form = (index: number) =>
        report.years[index].sources
          .map((s) => JSON.stringify([s.version, s.mapped, s.unmapped]))
          .sort();
      if (JSON.stringify(form(0)) !== JSON.stringify(form(i)))
        warnings.add("Form composition or mapping changed");
    }
    const before = prior?.review.years[i];
    if (before && JSON.stringify(before) !== JSON.stringify(y)) {
      const summary = (c: typeof counts | null) => (c ? c.met + "/" + c.sufficient : "withheld");
      changes.push(
        y.period +
          " · " +
          summary(before.rows[0].counts) +
          " → " +
          summary(counts) +
          " · source or population changed",
      );
    }
  }
  if (filter.periods.some((p) => p.program !== filter.program))
    report.trend = "Program comparison · review populations separately";
  else if (filter.periods.length > 2) report.trend = "First to last period · " + report.trend;
  const all = items.flat(),
    known = new Map<string, ResearchItem>();
  for (const r of all) {
    const prev = known.get(r.question);
    if (prev && prev.version !== r.version)
      warnings.add("Question revision boundary · " + r.question);
    if (prev && JSON.stringify(prev.mapping) !== JSON.stringify(r.mapping))
      warnings.add("Objective mapping changed · " + r.question);
    known.set(r.question, r);
  }
  const body = { review: report, activity: activities, items, warnings: [...warnings] };
  const revision = await digest([researchVersion, body]);
  if (prior && prior.revision !== revision && !changes.length)
    changes.push("Activity, item history or reporting policy changed");
  return {
    data: { ...body, revision, changes, prior: priorId } satisfies ResearchReport,
    populations,
  };
}
