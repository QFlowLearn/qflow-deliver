import {
  annualTrend,
  competencyKey,
  type AnnualCatalog,
  type AnnualFilter,
  type AnnualPacket,
  type AnnualPeriod,
  type AnnualReview,
  type AnnualRow,
  type AnnualSource,
  type Finding,
  type Points,
} from "@harbor/attempt-protocol";
import { programEvidence } from "../../../advising/timeline";
import { LaunchRequestError } from "../../../launch/create-preview-attempt";
import { sum } from "../../../results/standard";
import { respondZipAttachment } from "../handlers/reporting-responses";
import type { evidenceCatalog } from "./competency-evidence";

type Catalog = Awaited<ReturnType<typeof evidenceCatalog>>;
function fail(message: string): never {
  throw new LaunchRequestError(400, message);
}
function field(value: unknown, required = true, limit = 500) {
  if (typeof value !== "string" || value.length > limit || (required && !value.trim()))
    fail("Complete the required fields and check text lengths.");
  return value.trim().replace(/\s+/g, " ");
}
function date(value: unknown) {
  const text = field(value);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(text) ||
    !Number.isFinite(Date.parse(text)) ||
    !new Date(text).toISOString().startsWith(text)
  )
    fail("Choose a valid date.");
  return text;
}
function positive(v: unknown, max = 100) {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > max)
    fail("Enter a positive whole number within the allowed range.");
  return v;
}
function object(v: unknown) {
  if (!v || typeof v !== "object" || Array.isArray(v)) fail("Invalid annual review.");
  return v as Record<string, unknown>;
}
export async function digest(value: unknown) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, "0")).join("");
}
export async function listing(db: D1Database, tenant: string, { catalog }: Catalog) {
  const cohorts = (
    await db
      .prepare("SELECT id,title name FROM sections WHERE tenant_id=? ORDER BY title,id")
      .bind(tenant)
      .all<{ id: string; name: string }>()
  ).results;
  const groups = new Map<string, AnnualCatalog["programs"][number]>();
  const rows = await db
    .prepare(
      `SELECT ac.* FROM effective_advising_courses ac JOIN sections s ON s.id=ac.program WHERE s.tenant_id=? AND NOT EXISTS(SELECT 1 FROM exam_schedules e WHERE e.assignment_id=ac.assignment AND e.original_id IS NOT NULL) ORDER BY expected,assignment`,
    )
    .bind(tenant)
    .all<{ program: string; assignment: string; expected: string }>();
  for (const r of rows.results) {
    const a = catalog.assignments.find((a) => a.id === r.assignment);
    if (!a) continue;
    const group = groups.get(r.program) ?? {
      id: r.program,
      name: cohorts.find((s) => s.id === r.program)!.name,
      courses: [],
    };
    const sections = cohorts.filter((s) => s.id !== r.program && a.sections.includes(s.id));
    group.courses.push({
      id: a.id,
      name: a.title,
      expected: r.expected,
      course:
        sections.map((s) => s.name + " (" + s.id + ")").join(" / ") || a.title + " (" + a.id + ")",
    });
    groups.set(r.program, group);
  }
  return { programs: [...groups.values()], cohorts };
}
type List = Awaited<ReturnType<typeof listing>>;
export function parse(
  input: unknown,
  list: List,
  { catalog }: Catalog,
  research = false,
): AnnualFilter {
  const f = object(input);
  const program = list.programs.find((p) => p.id === f.program);
  if (
    !program ||
    !Array.isArray(f.periods) ||
    (research ? f.periods.length < 2 || f.periods.length > 10 : f.periods.length !== 2) ||
    (f.policy !== "first" && f.policy !== "latest" && !(research && f.policy === "best")) ||
    (f.scores !== "current" && f.scores !== "original")
  )
    fail(
      research
        ? "Choose a program, two to ten periods and an attempt policy."
        : "Choose a program and two academic periods.",
    );
  const periods = f.periods.map((entry): AnnualPeriod => {
    const p = object(entry),
      from = date(p.from),
      to = date(p.to);
    if (from > to || !Array.isArray(p.assignments) || !p.assignments.length)
      fail("Include assessments in both periods.");
    const selectedProgram =
      research && p.program ? list.programs.find((x) => x.id === p.program) : program;
    if (!selectedProgram) fail("Program unavailable.");
    const ids = new Set(p.assignments);
    const assignments = selectedProgram.courses
      .filter((a) => ids.has(a.id) && a.expected >= from && a.expected <= to)
      .map((a) => a.id);
    if (assignments.length !== ids.size) fail("Assessment outside program or period.");
    for (const key of [p.cohort, p.exclude])
      if (key !== "" && !list.cohorts.some((s) => s.id === key)) fail("Unknown cohort.");
    if (
      !catalog.assignments.some(
        (a) =>
          selectedProgram.courses.some((c) => c.id === a.id) &&
          a.competencies.some((c) => competencyKey(c) === p.skill),
      )
    )
      fail("Select a published competency in this program.");
    return {
      ...(research ? { program: selectedProgram.id } : {}),
      from,
      to,
      assignments,
      cohort: String(p.cohort),
      exclude: String(p.exclude),
      skill: String(p.skill),
      standard: field(p.standard, true, 120),
      threshold: positive(p.threshold),
    };
  });
  if (
    periods.some((p, i) =>
      periods.slice(0, i).some((q) => q.program === p.program && q.to >= p.from),
    )
  )
    fail("Order each program’s periods by date without overlap.");
  return {
    program: program.id,
    periods,
    target: positive(f.target),
    minimum: positive(f.minimum, 10000),
    policy: f.policy as AnnualFilter["policy"],
    scores: f.scores,
    equivalence: periods.every((p) => p.skill === periods[0].skill)
      ? ""
      : field(f.equivalence, false),
  };
}
function measure(
  name: string,
  level: AnnualRow["level"],
  members: Set<string>,
  points: Map<string, Points[]>,
  filter: AnnualFilter,
  period: AnnualPeriod,
  minimum: number,
): AnnualRow {
  let sufficient = 0,
    met = 0,
    assessed = 0;
  for (const id of members) {
    const scores = points.get(id) ?? [];
    if (!scores.length) continue;
    assessed++;
    if (scores.reduce((n, p) => n + p.items, 0) < filter.minimum) continue;
    sufficient++;
    const earned = sum(scores.map((p) => p.earned)),
      boundary = sum(
        scores.map((p) => p.possible),
        String(period.threshold),
      );
    if (!sum([earned, "-" + boundary]).startsWith("-")) met++;
  }
  const enrolled = members.size,
    missing = enrolled - sufficient;
  const counts = {
    enrolled,
    assessed,
    sufficient,
    missing,
    met,
    percent: sufficient ? (100 * met) / sufficient : null,
  };
  if (
    [
      enrolled,
      sufficient,
      assessed,
      met,
      sufficient - met,
      missing,
      enrolled - assessed,
      assessed - sufficient,
    ].some((n) => n > 0 && n < minimum)
  )
    return { name, level, status: "Suppressed", counts: null };
  return {
    name,
    level,
    counts,
    status: !enrolled
      ? "Empty cohort"
      : !assessed
        ? "Not assessed"
        : !sufficient
          ? "Insufficient"
          : 100 * met >= filter.target * sufficient
            ? "Target met"
            : "Below target",
  };
}
export type Population = {
  members: Set<string>;
  excluded: number;
  rows: Awaited<ReturnType<typeof programEvidence>>["rows"];
  selected: Map<string, string>;
};
export async function review(
  db: D1Database,
  tenant: string,
  base: Catalog,
  list: List,
  filter: AnnualFilter,
  populations?: Population[],
): Promise<AnnualReview> {
  const evidenceByProgram = new Map<string, Awaited<ReturnType<typeof programEvidence>>>();
  const { catalog, inventories } = base;
  const lookup = new Map(catalog.assignments.map((a) => [a.id, a]));
  const years = [];
  for (const p of filter.periods) {
    const program = list.programs.find((x) => x.id === (p.program ?? filter.program))!;
    const evidence =
      evidenceByProgram.get(program.id) ??
      (await programEvidence(
        db,
        tenant,
        program.id,
        filter.policy,
        filter.periods.flatMap((p) => p.assignments),
        filter.scores,
        base,
      ));
    evidenceByProgram.set(program.id, evidence);
    const selected = program.courses.filter((a) => p.assignments.includes(a.id));
    const skill = [...selected, ...program.courses]
      .flatMap((a) => lookup.get(a.id)!.competencies)
      .find((c) => competencyKey(c) === p.skill)!;
    const memberships = (
      await db
        .prepare(
          "SELECT section_id,learner_id FROM section_memberships WHERE section_id IN (?,?) AND status='active' AND role IN ('learner','student')",
        )
        .bind(p.cohort, p.exclude)
        .all<{ section_id: string; learner_id: string }>()
    ).results;
    const group = (section: string) =>
      new Set(memberships.filter((m) => m.section_id === section).map((m) => m.learner_id));
    const eligible = group(p.cohort),
      excluded = group(p.exclude);
    const enrolled = new Set(
      [...evidence.students.keys()].filter(
        (id) => (!p.cohort || eligible.has(id)) && !excluded.has(id),
      ),
    );
    const rows: AnnualRow[] = [],
      sources: AnnualSource[] = [];
    const observations = evidence.rows.filter(
      (r) => enrolled.has(r.learner) && p.assignments.includes(r.requirement),
    );
    populations?.push({
      members: enrolled,
      excluded: [...evidence.students.keys()].filter(
        (id) => (!p.cohort || eligible.has(id)) && excluded.has(id),
      ).length,
      rows: observations,
      selected: new Map(
        observations.flatMap((r) =>
          r.result && evidence.observations.get(r)?.status === "Released"
            ? [[r.result, r.learner] as const]
            : [],
        ),
      ),
    });
    function add(name: string, level: AnnualRow["level"], ids: string[]) {
      const points = new Map<string, Points[]>(),
        members = new Set<string>();
      for (const r of observations) {
        if (!ids.includes(r.requirement)) continue;
        members.add(r.learner);
        const point = evidence.observations.get(r);
        const value = point?.skills[p.skill];
        if (point?.status === "Released" && value)
          points.set(r.learner, [...(points.get(r.learner) ?? []), value]);
      }
      rows.push(
        measure(
          name,
          level,
          level === "Program" ? enrolled : members,
          points,
          filter,
          p,
          catalog.minimum,
        ),
      );
    }
    add(program.name, "Program", p.assignments);
    for (const course of new Set(selected.map((a) => a.course))) {
      const exams = selected.filter((a) => a.course === course);
      add(
        course,
        "Course",
        exams.map((a) => a.id),
      );
      for (const exam of exams) {
        add(exam.name, "Assessment", [exam.id]);
        for (const id of new Set([
          exam.id,
          ...observations.filter((r) => r.requirement === exam.id).map((r) => r.assignment),
        ])) {
          const a = lookup.get(id)!;
          const inventory = inventories.get(a.version) ?? new Map<string, typeof a.competencies>();
          let mapped = 0,
            unmapped = 0,
            otherEdition = 0;
          for (const mappings of inventory.values()) {
            if (!mappings.length) unmapped++;
            else if (mappings.some((c) => competencyKey(c) === p.skill)) mapped++;
            else if (mappings.some((c) => c.provider === skill.provider && c.id === skill.id))
              otherEdition++;
          }
          const inputs = observations
            .filter((r) => r.assignment === id)
            .map((r) => {
              const point = evidence.observations.get(r);
              return [
                r.learner,
                r.result,
                filter.scores === "current" ? r.revision : 0,
                point?.status,
                point?.skills[p.skill],
              ];
            });
          const revision = await digest([a.version, [...inventory], inputs]);
          sources.push({
            assignment: id,
            title: a.title,
            course,
            expected: exam.expected,
            version: a.version,
            makeup: id !== exam.id,
            mapped,
            unmapped,
            otherEdition,
            revision,
          });
        }
      }
    }
    // Withhold sibling rows as well so subtracting an assessment from its parent cannot reveal a small cell.
    if (rows.some((r) => !r.counts)) {
      for (const row of rows) {
        row.counts = null;
        row.status = "Suppressed";
      }
      for (const source of sources) source.revision = "Suppressed";
    }
    const section = (id: string) => list.cohorts.find((s) => s.id === id)?.name;
    years.push({
      period: p.from + " to " + p.to,
      cohort: section(p.cohort) ?? "All program members",
      exclude: section(p.exclude) ?? "None",
      skill,
      rows,
      sources,
    });
  }
  return {
    filter,
    program: years[0].rows[0].name,
    years,
    minimum: catalog.minimum,
    trend: annualTrend([years[0], years.at(-1)!], {
      ...filter,
      periods: [filter.periods[0], filter.periods.at(-1)!],
    }),
    revision: await digest([filter, years, catalog.minimum]),
  };
}

function decision(value: unknown): Finding {
  const f = object(value),
    supersedes = field(f.supersedes, false),
    follows = field(f.follows, false);
  return {
    finding: field(f.finding),
    owner: field(f.owner, true, 120),
    change: field(f.change),
    due: date(f.due),
    next: field(f.next, true, 120),
    uncertainty: field(f.uncertainty, false),
    supersedes,
    follows,
    explanation: field(f.explanation, !!supersedes),
    outcome: field(f.outcome, !!follows),
  };
}
function corrections(prior: AnnualPacket, current: AnnualReview) {
  const changes: string[] = [];
  for (const [i, y] of current.years.entries()) {
    const old = prior.years[i];
    const a = old.rows[0].counts,
      b = y.rows[0].counts;
    if (!a || !b) {
      changes.push(y.period + " · Comparison withheld");
      continue;
    }
    for (const key of ["enrolled", "assessed", "sufficient", "met", "missing"] as const)
      if (a[key] !== b[key])
        changes.push(y.period + " · " + key + " changed from " + a[key] + " to " + b[key]);
    for (const s of y.sources) {
      const prev = old.sources.find((v) => v.assignment === s.assignment);
      if (!prev || prev.revision !== s.revision)
        changes.push(s.title + " · " + (prev ? "Revised" : "Added") + " source " + s.assignment);
    }
    for (const s of old.sources)
      if (!y.sources.some((v) => v.assignment === s.assignment))
        changes.push("Removed source " + s.assignment);
  }
  return changes;
}
export async function annual(
  db: D1Database,
  tenant: string,
  actor: string,
  base: Catalog,
  input: Record<string, unknown>,
  authorized: string[] | null = null,
) {
  const operation = input.operation,
    minimum = base.catalog.minimum;
  const query =
    " FROM annual_reviews a JOIN competency_packets p ON p.id=a.packet_id WHERE p.tenant_id=? AND p.minimum_learners>=? AND (?3 IS NULL OR a.program IN (SELECT value FROM json_each(?3)))";
  const grants = authorized ? JSON.stringify(authorized) : null;
  const reply = (body: unknown) =>
    Response.json(body, { headers: { "Cache-Control": "private, no-store" } });
  if (operation === "annual-download") {
    const id = field(input.id);
    const file = await db
      .prepare("SELECT p.packet" + query + " AND p.id=?")
      .bind(tenant, minimum, grants, id)
      .first<ArrayBuffer>("packet");
    if (!file) throw new LaunchRequestError(404, "Packet unavailable.");
    return respondZipAttachment(new Uint8Array(file), id + ".zip");
  }
  const list = await listing(db, tenant, base);
  if (authorized) {
    list.programs = list.programs.filter((p) => authorized.includes(p.id));
    list.cohorts = list.cohorts.filter((p) => authorized.includes(p.id));
  }
  if (typeof operation === "string" && operation.startsWith("annual-research-"))
    return (await import("../../../reports/research-service")).research(
      db,
      tenant,
      actor,
      base,
      list,
      input,
      authorized,
    );
  if (operation === "annual-catalog") {
    const records = await db
      .prepare("SELECT a.snapshot" + query + " ORDER BY p.created_at DESC")
      .bind(tenant, minimum, grants)
      .all<{ snapshot: string }>();
    const archive = records.results.map((r) => {
      const { id, date, filter, finding, program } = JSON.parse(r.snapshot) as AnnualPacket;
      return {
        id,
        date,
        filter,
        finding,
        program: filter.program,
        name: program,
        supersedes: finding.supersedes,
        change: finding.change,
        next: finding.next,
      };
    });
    return reply({ ...list, archive } satisfies AnnualCatalog);
  }
  const filter = parse(input.filter, list, base);
  const result = await review(db, tenant, base, list, filter);
  if (operation === "annual-preview") return reply(result);
  if (operation !== "annual-approve") fail("Unknown annual review operation.");
  if (result.revision !== input.revision)
    throw new LaunchRequestError(
      409,
      "Evidence changed. Preview the current revisions before approving.",
    );
  const finding = decision(input.finding);
  const current = await db
    .prepare(
      "SELECT a.packet_id FROM annual_reviews a JOIN competency_packets p ON p.id=a.packet_id WHERE p.tenant_id=? AND a.program=? AND json_extract(a.snapshot,'$.filter')=? AND NOT EXISTS(SELECT 1 FROM annual_reviews n WHERE n.supersedes=a.packet_id) AND p.minimum_learners>=?",
    )
    .bind(tenant, filter.program, JSON.stringify(filter), minimum)
    .first<string>("packet_id");
  if (current && current !== finding.supersedes)
    fail("This measure is already approved. Prepare a correction from the archive.");
  async function previous(id: string) {
    if (!id) return;
    const frozen = await db
      .prepare(
        "SELECT a.snapshot" +
          query +
          " AND p.id=? AND a.program=? AND NOT EXISTS(SELECT 1 FROM annual_reviews n WHERE n.supersedes=p.id)",
      )
      .bind(tenant, minimum, grants, id, filter.program)
      .first<string>("snapshot");
    if (!frozen) fail("Choose the current packet for this program.");
    return JSON.parse(frozen) as AnnualPacket;
  }
  const old = await previous(finding.supersedes),
    link = await previous(finding.follows);
  if (old && old.years.some((y, i) => y.period !== result.years[i].period))
    fail("Corrections must refer to the same periods.");
  if (link && link.filter.periods[1].to >= filter.periods[1].from)
    fail("Follow-up requires a later review period.");
  const id = "annual-" + crypto.randomUUID(),
    date = new Date().toISOString();
  const packet: AnnualPacket = {
    ...result,
    id,
    date,
    finding,
    changes: old ? corrections(old, result) : [],
    priorAction: link
      ? link.finding.change + " · " + link.finding.owner + " · due " + link.finding.due
      : "",
  };
  const { bytes, warning } = await (
    await import("../../../reports/competency-packet")
  ).annualPacket(packet);
  await db.batch([
    db
      .prepare(
        "INSERT INTO competency_packets(id,tenant_id,scope,minimum_learners,created_at,packet) VALUES(?,?,?,?,?,?)",
      )
      .bind(id, tenant, "annual:" + filter.program, minimum, date, bytes),
    db
      .prepare(
        "INSERT INTO annual_reviews(packet_id,program,approved_by,supersedes,follows,snapshot) VALUES(?,?,?,?,?,?)",
      )
      .bind(
        id,
        filter.program,
        actor,
        finding.supersedes || null,
        finding.follows || null,
        JSON.stringify(packet),
      ),
  ]);
  return reply({ ...packet, warning });
}
