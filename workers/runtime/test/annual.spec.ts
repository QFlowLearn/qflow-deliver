import { it, expect, beforeEach } from "vitest";
import JSZip from "jszip";
import { annualFixture } from "../../../tests/fixtures/annual";
import {
  annualTrend,
  competencyKey,
  type AnnualFilter,
  type AnnualPacket,
  type AnnualReview,
} from "@harbor/attempt-protocol";
import { getJson, getTestEnv, postJson, publishFixture, resetBindings } from "./history-fixture";
const { HARBOR_DB: db } = getTestEnv();
const api = (operation: string, body: Record<string, unknown> = {}) =>
  postJson("/api/instructor/competency-evidence", { ...body, operation: "annual-" + operation });
const filter: AnnualFilter = {
  program: "test-program",
  minimum: 2,
  target: 80,
  scores: "current",
  policy: "latest",
  equivalence: "",
  periods: [2025, 2026].map((y) => ({
    from: y + "-01-01",
    to: y + "-12-31",
    cohort: "test-" + y,
    exclude: "",
    assignments: ["test-" + y],
    threshold: 80,
    standard: "rubric-1",
    skill: competencyKey({
      provider: "engineering",
      id: "DATA-04",
      version: "2024",
      uri: null,
      label: "Data",
    }),
  })),
};
const finding = {
  finding: "Below target <review>",
  change: "Introduce a workshop",
  owner: "Program director",
  due: "2027-01-01",
  next: "2027",
  uncertainty: "Cohort composition changed",
  supersedes: "",
  explanation: "",
  follows: "",
  outcome: "",
};
async function preview(f = filter) {
  const res = await api("preview", { filter: f });
  if (!res.ok) throw new Error(await res.text());
  return res.json<AnnualReview>();
}
async function approve(r: AnnualReview, fields: Partial<typeof finding> = {}) {
  const response = await api("approve", {
    filter: r.filter,
    revision: r.revision,
    finding: { ...finding, ...fields },
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json<AnnualPacket>();
}
async function file(id: string) {
  const res = await api("download", { id });
  expect(res.status).toBe(200);
  return new Uint8Array(await res.arrayBuffer());
}
const sql = (q: string) => db.prepare(q).run();
beforeEach(async () => {
  await resetBindings();
  await sql("DELETE FROM sections WHERE source_kind='annual-fixture'");
  await sql("DELETE FROM harbor_learners WHERE id LIKE 'test-%-private-%'");
  await sql("DELETE FROM annual_reviews");
  await sql("DELETE FROM competency_packets WHERE scope='annual:test-program'");
  await sql("DELETE FROM competency_reporting_policy");
  const v = await publishFixture({ tenantId: "tenant_local_demo", assessmentSlug: "annual" });
  await db.batch(
    annualFixture("test", v.assessmentVersionId, v.assessmentId).map((q) => db.prepare(q)),
  );
});
it("loads standards mastery on the analytics page for 100 released results plus a pending result", async () => {
  const report = await getJson("/api/instructor/assignments/test-2025/reporting");
  expect(report.status).toBe(200);
  expect(await report.json()).toMatchObject({
    standardsMastery: { rows: [{ scoredAttemptCount: 100 }] },
  });
});
it("reconciles unique students across published sources and freezes an immutable correction chain", async () => {
  const r = await preview();
  expect(r.trend).toBe("Decline of 5 percentage points");
  for (const [index, enrolled, met, missing] of [
    [0, 110, 76, 10],
    [1, 105, 71, 5],
  ]) {
    const year = r.years[index];
    expect(year.rows).toHaveLength(3);
    for (const row of year.rows)
      expect(row.counts).toEqual({
        enrolled,
        assessed: 100,
        sufficient: 100,
        met,
        missing,
        percent: met,
      });
  }
  const packet = await approve(r);
  const original = await file(packet.id);
  const zip = await JSZip.loadAsync(original);
  const html = await zip.file("review.html")!.async("string");
  expect(html).toContain("&lt;review&gt;");
  expect(html).toContain("Decline of 5 percentage points");
  const csv = await zip.file("attainment.csv")!.async("string");
  expect(csv).toContain(",110,100,100,76,10,76,");
  expect(csv).toContain(",105,100,100,71,5,71,");
  expect(await zip.file("review.pdf")!.async("string")).toContain("/StructTreeRoot");
  for (const name of Object.keys(zip.files))
    expect(await zip.file(name)!.async("string")).not.toMatch(
      /private-|PRIVATE ANSWER|Private student/,
    );
  await sql(
    "UPDATE attempt_result_items SET base_score=score,base_max_score=max_score,score=10 WHERE attempt_result_id='attempt-test-2026-private-72'",
  );
  expect((await api("approve", { filter, revision: r.revision, finding })).status).toBe(409);
  expect((await preview({ ...filter, scores: "original" })).years[1].rows[0].counts?.met).toBe(71);
  const amended = await preview();
  expect(amended.years[1].rows[0].counts?.met).toBe(72);
  expect((await api("approve", { filter, revision: amended.revision, finding })).status).toBe(400);
  const next = await approve(amended, {
    supersedes: packet.id,
    explanation: "Faculty corrected item credit",
  });
  expect(next.changes.join(" ")).toMatch(/met changed from 71 to 72.*Revised source test-2026/);
  await sql("DELETE FROM section_memberships WHERE section_id='test-2025'");
  await sql("DELETE FROM assessment_item_standard_alignments");
  expect(await file(packet.id)).toEqual(original);
  await sql("INSERT INTO competency_reporting_policy VALUES('tenant_local_demo',11)");
  expect((await api("download", { id: packet.id })).status).toBe(404);
});
it("suppresses totals and sources before returning a preview or any representation", async () => {
  await sql("INSERT INTO competency_reporting_policy VALUES('tenant_local_demo',6)");
  const r = await preview();
  expect(r.years[0].rows[0].counts?.met).toBe(76);
  expect(r.years[1].rows.every((row) => row.counts === null)).toBe(true);
  expect(r.years[1].sources[0].revision).toBe("Suppressed");
  expect(r.trend).toContain("No trend");
  const zip = await JSZip.loadAsync(await file((await approve(r)).id));
  for (const name of ["review.html", "attainment.csv", "sources.csv"]) {
    const content = await zip.file(name)!.async("string");
    expect(content).toContain("Suppressed");
    expect(content).not.toMatch(/71%|,105,100,100,71,/);
  }
});
it("keeps an empty cohort unavailable and separates changed editions from renamed labels and thresholds", async () => {
  const r = await preview();
  r.years[1].skill.label = "Renamed";
  expect(annualTrend(r.years, r.filter)).toBe(r.trend);
  r.filter.periods[1].skill = "another edition";
  expect(annualTrend(r.years, r.filter)).toContain("identities differ");
  r.filter.equivalence = "Committee resolution 7";
  expect(annualTrend(r.years, r.filter)).toContain("documented equivalence");
  r.filter.periods[1].threshold = 75;
  expect(annualTrend(r.years, r.filter)).toContain("standard changed");
  const empty = structuredClone(filter);
  empty.periods[0].exclude = "test-2025";
  expect((await preview(empty)).years[0].rows[0]).toMatchObject({
    status: "Empty cohort",
    counts: { enrolled: 0, percent: null },
  });
});

async function additionalExam(id: string, year: number) {
  await sql(`INSERT INTO assignments(id,assessment_id,assessment_version_id,title,status,policy_snapshot_json,created_by_role,created_by_id,created_at,updated_at)
 SELECT '${id}',assessment_id,assessment_version_id,'Lab ${id}',status,policy_snapshot_json,created_by_role,created_by_id,created_at,updated_at FROM assignments WHERE id='test-2026'`);
  await sql(`INSERT INTO advising_courses VALUES('test-program','${id}','${year}-07-01')`);
  await sql(
    `INSERT INTO assignment_learner_targets VALUES('${id}','${id}','test-2026-private-1','now')`,
  );
}
async function extraScore(assignment: string, id: string, day: number, earned: number) {
  const at = "2026-07-0" + day;
  await sql(`INSERT INTO attempt_entries(id,assessment_version_id,launch_mode,actor_kind,actor_id,delivery_policy_snapshot,manifest_object_key,current_item_id,current_item_href,created_at,assignment_id)
 SELECT '${id}',assessment_version_id,launch_mode,actor_kind,actor_id,delivery_policy_snapshot,manifest_object_key,current_item_id,current_item_href,'${at}','${assignment}' FROM attempt_entries WHERE id='attempt-test-2026-private-1'`);
  await sql(`INSERT INTO result_finalizations(id,attempt_id,assessment_version_id,assignment_id,source_receipt_id,source_sequence_number,status,materialized_from,submitted_at,finalized_at,created_at,updated_at)
 SELECT id,id,assessment_version_id,assignment_id,id,1,'complete','compatibility-submission-summary','${at}','${at}','${at}','${at}' FROM attempt_entries WHERE id='${id}'`);
  await sql(`INSERT INTO attempt_results(id,attempt_id,result_finalization_id,assessment_version_id,assignment_id,source_receipt_id,status,summary_source,total_score,max_score,submitted_at,finalized_at,created_at,updated_at)
 SELECT id,id,id,assessment_version_id,assignment_id,id,'complete','compatibility-submission-summary',${earned},10,'${at}','${at}','${at}','${at}' FROM attempt_entries WHERE id='${id}'`);
  await sql(`INSERT INTO attempt_result_items(id,attempt_result_id,item_id,answered,score,max_score,created_at)
 SELECT '${id}'||item_id,'${id}',item_id,1,${earned},10,'now' FROM attempt_result_items WHERE attempt_result_id='attempt-test-2026-private-1'`);
}
it("pools a second course once per learner and replaces just the intended attempt and requirement", async () => {
  const f = structuredClone(filter);
  f.periods[1].assignments.push("lab");
  await additionalExam("lab", 2026);
  await extraScore("lab", "first", 1, 10);
  await extraScore("lab", "repeat", 2, 6);
  const withheld = await preview(f);
  expect(withheld.years[1].rows.every((r) => !r.counts)).toBe(true);
  await sql("INSERT INTO competency_reporting_policy VALUES('tenant_local_demo',1)");
  expect((await preview(f)).years[1].rows[0].counts).toMatchObject({
    enrolled: 105,
    sufficient: 100,
    met: 70,
  });
  expect((await preview({ ...f, policy: "first" })).years[1].rows[0].counts?.met).toBe(71);
  await additionalExam("replacement", 2026);
  await extraScore("replacement", "makeup", 3, 10);
  await sql(
    `INSERT INTO exam_schedules(assignment_id,original_id,published) VALUES('replacement','test-2026','{"seats":{"test-2026-private-1":{}}}')`,
  );
  const replaced = await preview(f);
  expect(replaced.years[1].rows[0].counts?.met).toBe(71);
  expect(replaced.years[1].sources.find((s) => s.makeup)?.assignment).toBe("replacement");
  await sql(
    "UPDATE attempt_result_items SET max_score=0,score=0 WHERE id=(SELECT MIN(id) FROM attempt_result_items WHERE attempt_result_id='makeup')",
  );
  expect((await preview(f)).years[1].rows[0].counts?.met).toBe(70);
});
it("links next year's assessment to a frozen action and rejects a missing outcome", async () => {
  const old = await approve(await preview());
  await additionalExam("future", 2027);
  await sql(
    "INSERT INTO assignment_section_targets VALUES('future-section','future','test-2026','now')",
  );
  const next = structuredClone(filter);
  next.periods = [
    filter.periods[1],
    { ...filter.periods[1], assignments: ["future"], from: "2027-01-01", to: "2027-12-31" },
  ];
  const r = await preview(next);
  expect(
    (
      await api("approve", {
        filter: next,
        revision: r.revision,
        finding: { ...finding, follows: old.id },
      })
    ).status,
  ).toBe(400);
  const linked = await approve(r, { follows: old.id, outcome: "Evidence still pending" });
  expect(linked.priorAction).toContain(finding.change);
  expect(linked.years[1].rows[0].status).toBe("Not assessed");
});
it("keeps repeated headings and reading order across long, tagged committee tables", async () => {
  const r = await preview();
  r.years[0].rows.push(
    ...Array.from({ length: 20 }, (_, i) => ({
      ...r.years[0].rows[1],
      name: "Applied laboratory methods and quantitative analysis ".repeat(3) + i,
    })),
  );
  const { renderAnnual } = await import("../src/reports/performance-pdf");
  const pdf = await renderAnnual({
    ...r,
    date: "2027-01-01",
    id: "review",
    changes: [],
    priorAction: "",
    finding,
  });
  const text = pdf.toString("latin1");
  const tables = text.match(/\/S \/Table\b/g)?.length ?? 0;
  expect(tables).toBeGreaterThan(6);
  expect(text.match(/\/S \/TH\b/g)).toHaveLength((tables - 2) * 8 + 10);
  expect(text.match(/\/S \/TD\b/g)).toHaveLength(26 * 8 + 10);
});

it("tracks two linked requirements through a real annual packet correction and preserves the signed archive", async () => {
  const url = "/api/accreditation";
  const program = "test-program";
  const call = (input: Record<string, unknown>) => postJson(url, { program, ...input });
  async function view(input: Record<string, unknown>) {
    const response = await call(input);
    expect(response.status, await response.clone().text()).toBe(200);
    return response.json<import("@harbor/attempt-protocol").AccreditationWorkspace>();
  }
  const packet = await approve(await preview());
  const original = await file(packet.id);
  const raw = [
    "Code\tParent\tRequirement\tEvidence\tPrevious",
    "DATA\t\tInterpret data\tAttainment",
    "SUB\tDATA\tInterpret a graph\tAttainment",
    "DOC\t\tFaculty minutes\tDocument",
  ].join("\n");
  const previewed = await view({ operation: "preview", raw });
  const spec = {
    raw,
    operation: "create",
    preview: JSON.stringify(previewed.preview),
    approved: "yes",
    name: "Engineering",
    edition: "2025",
    reference: "Senate 42",
    cohort: "Program",
    committee: "Academic council",
    owner: "Director",
    from: "2025-01-01",
    to: "2027-01-01",
    checkpoints: "2025-12-31,2026-12-31",
    due: "2026-12-31",
    target: 70,
  };
  const created = await view(spec);
  const cycle = created.cycle!.id;
  const source = packet.id + "#1";
  for (const code of ["DATA", "SUB"]) {
    const command = { cycle, code, operation: "record", reason: "Private committee note" };
    const linked = await view({
      ...command,
      action: "Link",
      source,
      access: "External",
      checkpoint: "2026-12-31",
    });
    const row = linked.rows.find((r) => r.requirement.code === code)!;
    expect(row.gaps).toContain("Awaiting approval");
    await view({ ...command, action: "Accept", link: row.links[0].entry.id });
    const closed = await view({ ...command, action: "Close" });
    expect(closed.rows.find((r) => r.requirement.code === code)?.next).toBe("Closed");
  }
  const published = await view({ cycle, operation: "publish", approved: "yes" });
  const request = { operation: "download", cycle, id: published.editions[0].id };
  const bytes = async () => new Uint8Array(await (await call(request)).arrayBuffer());
  const first = await bytes(),
    archive = await JSZip.loadAsync(first);
  const index = await archive.file("index.html")!.async("string");
  expect(index).toContain("Faculty minutes");
  const refs = [...index.matchAll(/href="([^"]+)"/g)];
  expect(refs).toHaveLength(2);
  for (const [, ref] of refs)
    expect(await archive.file(ref)!.async("string")).toContain("71 of 100");
  expect(await archive.file("index.pdf")!.async("string")).toContain("/StructTreeRoot");
  expect(await archive.file("receipt.csv")!.async("string")).toContain(
    "DOC,Document,No sufficient",
  );
  for (const entry of Object.values(archive.files))
    if (!entry.dir)
      expect(await entry.async("string")).not.toMatch(
        /Private committee|private-|PRIVATE ANSWER|Private student|local-demo-staff/,
      );
  await sql(
    "UPDATE attempt_result_items SET base_score=score,base_max_score=max_score,score=10 WHERE attempt_result_id='attempt-test-2026-private-72'",
  );
  const corrected = await approve(await preview(), {
    supersedes: packet.id,
    explanation: "Revised source credit",
  });
  const affected = await view({ operation: "view", cycle });
  expect(affected.sources.find((s) => s.id === corrected.id + "#1")?.measure?.met).toBe(72);
  expect(affected.rows.map((r) => r.revisit)).toEqual([true, true, false]);
  expect(affected.rows[0].decision).toEqual(published.rows[0].decision);
  expect(affected.sources.find((s) => s.id === source)?.replacement).toBe(corrected.id);
  expect(await bytes()).toEqual(first);
  expect(await file(packet.id)).toEqual(original);
  const split = [
    "Code\tParent\tRequirement\tEvidence\tPrevious",
    "DATA\t\tData interpretation\tAttainment",
    "A\tDATA\tBars\tAttainment\tSUB",
    "B\tDATA\tLines\tAttainment\tSUB",
  ].join("\n");
  const migration = await view({ operation: "preview", raw: split, previous: cycle });
  expect(migration.preview?.changes.join(" ")).toMatch(/Wording changed.*Split.*Retired/);
  const next = await view({
    ...spec,
    edition: "2027",
    previous: cycle,
    raw: split,
    reason: "Separate chart methods",
    preview: JSON.stringify(migration.preview),
  });
  expect(next.rows[1].links[0].entry.origin).toContain(cycle);
  expect(next.rows[2].decision).toBeUndefined();
  expect(await bytes()).toEqual(first);
  const other = await view({ ...spec, name: "Évaluation 医学" });
  const alt = await view({ operation: "publish", approved: "yes", cycle: other.selected });
  const alternative = await JSZip.loadAsync(
    await (
      await call({ operation: "download", cycle: other.selected, id: alt.editions[0].id })
    ).arrayBuffer(),
  );
  expect(alternative.file("index.pdf")).toBeNull();
  expect(await alternative.file("index.html")!.async("string")).toContain("Évaluation 医学");
  expect(await alternative.file("receipt.csv")!.async("string")).toContain("PDF omitted");
  await sql("INSERT INTO competency_reporting_policy VALUES('tenant_local_demo',11)");
  expect((await call(request)).status).toBe(403);
  const restricted = await view({ operation: "view", cycle });
  expect(restricted.rows[0].gaps).toContain("Suppressed");
  expect(JSON.stringify(restricted)).not.toContain("71 of 100");
});
