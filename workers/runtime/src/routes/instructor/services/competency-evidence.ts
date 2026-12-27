import { outcomeSummary } from "../../../results/follow-up-report";
import {
  competencyKey,
  type Competency,
  type EvidenceCatalog,
  type EvidenceFilter,
  type EvidenceRow,
  type EvidenceCounts,
  type EvidenceSnapshot,
} from "@harbor/attempt-protocol";
import { LaunchRequestError } from "../../../launch/create-preview-attempt";

export async function evidenceCatalog(
  db: D1Database,
  tenant: string,
  allowed: readonly string[] | null,
) {
  const policy = await db
    .prepare("SELECT minimum_learners FROM competency_reporting_policy WHERE tenant_id=?")
    .bind(tenant)
    .first<number>("minimum_learners");
  const { results } = await db
    .prepare(`SELECT a.id,a.title,a.assessment_version_id version
 FROM assignments a JOIN assessments s ON s.id=a.assessment_id
 WHERE s.tenant_id=? AND (? IS NULL OR a.id IN (SELECT value FROM json_each(?)))
 ORDER BY a.created_at,a.id`)
    .bind(tenant, allowed && JSON.stringify(allowed), allowed && JSON.stringify(allowed))
    .all<{ id: string; title: string; version: string }>();
  const sections = await db
    .prepare(
      `SELECT s.id,s.title,t.assignment_id FROM sections s JOIN assignment_section_targets t ON t.section_id=s.id WHERE s.tenant_id=? AND t.assignment_id IN (SELECT value FROM json_each(?)) ORDER BY s.title`,
    )
    .bind(tenant, JSON.stringify(results.map((a) => a.id)))
    .all<{ id: string; title: string; assignment_id: string }>();
  const mappings = await db
    .prepare(`SELECT i.assessment_version_id version,i.item_id,m.provider_id provider,m.standard_id id,m.standard_label label,m.standard_uri uri,json_extract(m.metadata_json,'$.standardVersion') standardVersion,json_extract(m.metadata_json,'$.identitySource') source
 FROM assessment_item_metadata i LEFT JOIN assessment_item_standard_alignments m ON i.assessment_version_id=m.assessment_version_id AND i.item_id=m.item_id
 WHERE i.assessment_version_id IN (SELECT value FROM json_each(?)) ORDER BY i.item_id`)
    .bind(JSON.stringify(results.map((a) => a.version)))
    .all<{
      version: string;
      item_id: string;
      provider: string | null;
      id: string | null;
      label: string | null;
      uri: string | null;
      standardVersion: string | null;
      source: string | null;
    }>();
  const inventories = new Map<string, Map<string, Competency[]>>();
  for (const m of mappings.results) {
    const inventory = inventories.get(m.version) ?? new Map<string, Competency[]>();
    inventories.set(m.version, inventory);
    const aligned = inventory.get(m.item_id) ?? [];
    inventory.set(m.item_id, aligned);
    // Older QTI imports copied label text into the ID when neither GUID nor URI existed.
    if (m.id && m.source !== "label" && (m.source || m.uri || m.id !== m.label)) {
      aligned.push({
        id: m.id,
        provider: m.provider,
        version: m.standardVersion,
        uri: m.uri,
        label: m.label,
      });
    }
  }
  const catalog: EvidenceCatalog = {
    minimum: policy ?? 5,
    sections: [
      ...new Map(sections.results.map((s) => [s.id, { id: s.id, title: s.title }])).values(),
    ],
    assignments: results.map((a) => {
      const items = [...(inventories.get(a.version)?.values() ?? [])];
      return {
        ...a,
        sections: sections.results.filter((s) => s.assignment_id === a.id).map((s) => s.id),
        unmapped: items.filter((i) => !i.length).length,
        competencies: [...new Map(items.flat().map((c) => [competencyKey(c), c])).values()],
      };
    }),
  };
  return { catalog, inventories };
}

function validDate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().startsWith(value)
  );
}
export function selectEvidence(catalog: EvidenceCatalog, input: Record<string, unknown>) {
  const { assignmentIds, section, from, to, policy, competency } = input;
  if (
    !Array.isArray(assignmentIds) ||
    !assignmentIds.length ||
    new Set(assignmentIds).size !== assignmentIds.length ||
    !validDate(from) ||
    !validDate(to) ||
    from > to ||
    (policy !== "first" && policy !== "latest") ||
    typeof competency !== "string" ||
    (section !== null && typeof section !== "string")
  )
    throw new LaunchRequestError(400, "Choose assignments, dates, cohort and attempt policy.");
  const selectedIds = new Set<unknown>(assignmentIds);
  const assignments = catalog.assignments.filter(
    (a) => selectedIds.has(a.id) && (section === null || a.sections.includes(section)),
  );
  if (assignments.length !== selectedIds.size)
    throw new LaunchRequestError(403, "Assignment or cohort outside reporting scope.");
  const standard = assignments
    .flatMap((a) => a.competencies)
    .find((c) => competencyKey(c) === competency);
  if (!standard) throw new LaunchRequestError(400, "Select a published competency.");
  const filter: EvidenceFilter = {
    assignmentIds: assignments.map((a) => a.id),
    section,
    from,
    to,
    policy,
    competency,
  };
  return {
    filter,
    assignments,
    standard,
    cohort: catalog.sections.find((s) => s.id === section)?.title ?? "All participating learners",
    minimum: catalog.minimum,
  };
}

type Selection = ReturnType<typeof selectEvidence>;
type Inventory = Map<string, Competency[]>;
function empty(): EvidenceCounts {
  return { learners: 0, observations: 0, earned: 0, possible: 0, missing: 0, excluded: 0 };
}

async function assignmentRow(
  db: D1Database,
  a: Selection["assignments"][number],
  inventory: Inventory,
  selection: Selection,
): Promise<EvidenceRow> {
  const { filter, minimum, standard } = selection;
  const selected = new Map<string, number>();
  const incompatibleItems: number[] = [],
    unmappedItems: number[] = [];
  let position = 0;
  for (const [id, standards] of inventory) {
    position++;
    if (!standards.length) unmappedItems.push(position);
    if (standards.some((c) => competencyKey(c) === filter.competency)) selected.set(id, position);
    else if (standards.some((c) => c.id === standard.id && c.provider === standard.provider))
      incompatibleItems.push(position);
  }
  const row: EvidenceRow = {
    assignmentId: a.id,
    title: a.title,
    version: a.version,
    unmapped: a.unmapped,
    incompatible: incompatibleItems.length,
    incompatibleItems,
    unmappedItems,
    aligned: selected.size,
    status: incompatibleItems.length ? "Incompatible version" : "No aligned items",
    counts: null,
    first: null,
    last: null,
    items: [],
    report: null,
  };
  if (!selected.size) return row;
  const order = filter.policy === "first" ? "ASC" : "DESC";
  // Rank submissions before joining items so a missing question cannot cherry-pick a retake.
  const { results } = await db
    .prepare(`WITH ranked AS (
 SELECT r.id,e.actor_id,r.submitted_at,
 ROW_NUMBER() OVER(PARTITION BY e.actor_id ORDER BY r.submitted_at ${order},r.finalized_at ${order},r.id ${order}) rank
 FROM attempt_results r JOIN attempt_entries e ON r.attempt_id=e.id
 WHERE r.assignment_id=? AND r.assessment_version_id=? AND e.actor_kind='student-learner' AND e.actor_id IS NOT NULL
 AND r.status IN ('complete','rescored') AND date(r.submitted_at) BETWEEN ? AND ?
 AND NOT EXISTS(SELECT 1 FROM json_each(r.test_outcome_variables_json) WHERE json_extract(value,'$.identifier')='HARBOR_SEQUENCE_TARGET')
 AND (? IS NULL OR EXISTS(SELECT 1 FROM section_memberships sm WHERE sm.section_id=? AND sm.status='active' AND sm.learner_id=e.actor_id)))
 SELECT r.id,r.submitted_at,i.item_id,i.score,i.max_score,COALESCE(i.base_score,i.score) original,COALESCE(i.base_max_score,i.max_score) original_max FROM ranked r
 LEFT JOIN attempt_result_items i ON i.attempt_result_id=r.id AND i.item_id IN (SELECT value FROM json_each(?))
 WHERE rank=1 ORDER BY r.submitted_at`)
    .bind(
      a.id,
      a.version,
      filter.from,
      filter.to,
      filter.section,
      filter.section,
      JSON.stringify([...selected.keys()]),
    )
    .all<{
      id: string;
      submitted_at: string;
      item_id: string | null;
      score: number | null;
      max_score: number | null;
      original: number | null;
      original_max: number | null;
    }>();
  row.status = "No results";
  if (!results.length) return row;
  const counts = empty();
  const learners = new Set<string>();
  const items = new Map(
    [...selected].map(([id, number]) => [
      id,
      {
        ...empty(),
        number,
        originalEarned: 0,
        originalPossible: 0,
        revisions: [] as EvidenceRow["items"][number]["revisions"],
      },
    ]),
  );
  for (const r of results) {
    if (!r.item_id) continue;
    const item = items.get(r.item_id)!;
    if (r.original !== null && r.original_max !== null && r.original_max > 0) {
      item.originalEarned += r.original;
      item.originalPossible += r.original_max;
    }
    if (r.max_score === 0) {
      item.excluded++;
      counts.excluded++;
      continue;
    }
    if (r.score === null || r.max_score === null || r.max_score < 0) {
      item.missing++;
      counts.missing++;
      continue;
    }
    learners.add(r.id);
    item.learners++;
    for (const target of [counts, item]) {
      target.observations++;
      target.earned += r.score;
      target.possible += r.max_score;
    }
  }
  counts.learners = learners.size;
  const small = (n: number) => n > 0 && n < minimum;
  if (
    small(new Set(results.map((r) => r.id)).size) ||
    small(counts.learners) ||
    [...items.values()].some((i) => small(i.learners) || small(i.learners + i.missing + i.excluded))
  ) {
    row.status = "Suppressed";
    return row;
  }
  const followUp = await outcomeSummary(db, a.id, [...learners], minimum);
  if (followUp) row.followUp = followUp;
  row.counts = counts;
  row.status = counts.observations
    ? "Scored"
    : counts.missing
      ? "Missing scores"
      : counts.excluded
        ? "Excluded"
        : "No results";
  row.first = results[0].submitted_at.slice(0, 10);
  row.last = results.at(-1)!.submitted_at.slice(0, 10);
  const revisions = await db
    .prepare(`SELECT DISTINCT m.item_id,m.id,m.action,m.status,m.updated_at date FROM score_amendments m JOIN score_amendment_applications x ON x.amendment_id=m.id
 WHERE m.assignment_id=? AND m.assessment_version_id=? AND x.attempt_result_id IN (SELECT value FROM json_each(?)) ORDER BY date,m.id`)
    .bind(a.id, a.version, JSON.stringify([...new Set(results.map((r) => r.id))]))
    .all<{ item_id: string; id: string; action: string; status: string; date: string }>();
  for (const { item_id, ...revision } of revisions.results)
    items.get(item_id)?.revisions.push(revision);
  row.items = [...items.values()];
  const report = await db
    .prepare(`SELECT p.id,p.edition,json_extract(p.snapshot,'$.approvedAt') approvedAt,
 json_extract(p.snapshot,'$.reviewedAt') reviewedAt,json_extract(p.snapshot,'$.role') role,json_extract(p.snapshot,'$.revisions') revisions,
 (SELECT count(*) FROM score_amendment_applications x JOIN attempt_results r ON x.attempt_result_id=r.id WHERE r.assignment_id=p.assignment_id AND r.assessment_version_id=?)<>json_extract(p.snapshot,'$.revisions')
 OR EXISTS(SELECT 1 FROM attempt_results r WHERE r.assignment_id=p.assignment_id AND r.assessment_version_id=? AND r.updated_at>json_extract(p.snapshot,'$.approvedAt')) changed
 FROM performance_reports p WHERE p.assignment_id=? AND json_extract(p.snapshot,'$.version')=? ORDER BY p.edition DESC LIMIT 1`)
    .bind(a.version, a.version, a.id, a.version)
    .first<{
      id: string;
      edition: number;
      approvedAt: string;
      reviewedAt: string;
      role: string;
      revisions: number;
      changed: number;
    }>();
  if (report) row.report = { ...report, changed: !!report.changed };
  return row;
}
export async function evidenceSnapshot(
  db: D1Database,
  selection: Selection,
  inventories: Map<string, Inventory>,
): Promise<EvidenceSnapshot> {
  const { assignments, ...fields } = selection;
  const rows: EvidenceRow[] = [];
  for (const a of assignments)
    rows.push(await assignmentRow(db, a, inventories.get(a.version) ?? new Map(), selection));
  return { ...fields, rows, generatedAt: new Date().toISOString() };
}

export async function programCatalog(db: D1Database, tenant: string, programs: string[] | null) {
  const ids = programs
    ? (
        await db
          .prepare(
            "WITH originals AS (SELECT assignment FROM effective_advising_courses WHERE program IN (SELECT value FROM json_each(?))) SELECT assignment FROM originals UNION SELECT assignment_id assignment FROM exam_schedules WHERE original_id IN (SELECT assignment FROM originals)",
          )
          .bind(JSON.stringify(programs))
          .all<{ assignment: string }>()
      ).results.map((r) => r.assignment)
    : null;
  const base = await evidenceCatalog(db, tenant, ids);
  if (programs)
    base.catalog.sections = base.catalog.sections.filter((s) => programs.includes(s.id));
  if (programs)
    for (const a of base.catalog.assignments)
      a.sections = a.sections.filter((id) => programs.includes(id));
  return base;
}
