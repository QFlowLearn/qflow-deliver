import { identity, request, grant } from "./assigned-fixture";
import { additionalExam, extraScore } from "./annual-fixture";
import { deliverResearch } from "../src/reports/research-service";
import { it, expect, beforeEach } from "vitest";
import JSZip from "jszip";
import { annualFixture } from "../../../tests/fixtures/annual";
import {
  type ResearchQuestion,
  type ResearchReport,
  competencyKey,
  type AnnualFilter,
  type AnnualReview,
} from "@harbor/attempt-protocol";
import { getTestEnv, postJson, publishFixture, resetBindings } from "./history-fixture";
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
const sql = (q: string) => db.prepare(q).run();
beforeEach(async () => {
  await resetBindings();
  for (const table of [
    "research_runs",
    "research_editions",
    "research_questions",
    "research_identifiers",
    "research_destinations",
  ])
    await sql("DELETE FROM " + table);
  await sql("DELETE FROM sections WHERE source_kind='annual-fixture'");
  await sql("DELETE FROM harbor_learners WHERE id LIKE 'test-%-private-%'");
  await sql("DELETE FROM annual_reviews");
  await sql("DELETE FROM competency_packets WHERE scope='annual:test-program'");
  await sql("DELETE FROM competency_reporting_policy");
  const v = await publishFixture({ tenantId: "tenant_local_demo", assessmentSlug: "annual" });
  await db.batch(
    annualFixture("test", v.assessmentVersionId, v.assessmentId, [
      [2025, 200, 160, 200],
      [2026, 200, 162, 180],
    ]).map((q) => db.prepare(q)),
  );
});
async function action<T>(op: string, fields: Record<string, unknown> = {}) {
  const res = await api("research-" + op, fields);
  if (!res.ok) throw new Error(res.status + " " + (await res.text()));
  return res.json<T>();
}
async function save(f = filter) {
  return (await action<{ id: string }>("save", { title: "Quantitative reasoning <QR>", filter: f }))
    .id;
}
const preview = (id: string) => action<ResearchReport>("preview", { id });
const publish = (id: string, r: ResearchReport) =>
  action<{ id: string }>("publish", { id, revision: r.revision, prior: r.prior });
async function download(id: string) {
  const r = await api("research-download", { id });
  expect(r.status).toBe(200);
  return new Uint8Array(await r.arrayBuffer());
}
it("reproduces both committee editions from the manifest and aggregate files after a correction", async () => {
  const id = await save(),
    r = await preview(id);
  expect(r.review.trend).toBe("Increase of 10 percentage points");
  expect(r.activity[1]).toMatchObject({
    exams: 1,
    sittings: 1,
    students: 181,
    submissions: 181,
    pending: null,
    manual: 0,
  });
  expect(r.items[1][0]).toMatchObject({ scored: 180, difficulty: null, exposure: "First" });
  const annual = await (await api("preview", { filter })).json<AnnualReview>();
  expect(r.review.years).toEqual(annual.years);
  const old = await publish(id, r);
  const original = await download(old.id);
  async function reproduce(bytes: Uint8Array, met: number, rate: string) {
    const zip = await JSZip.loadAsync(bytes);
    const read = (name: string) => zip.file(name)!.async("string");
    const m = JSON.parse(await read("manifest.json"));
    expect(m.filter.policy).toBe("latest");
    for (const f of m.files) {
      const contents = await read(f.name);
      expect(contents).not.toMatch(/PRIVATE ANSWER|private-|Private student/);
      const hash = await crypto.subtle.digest(
        "SHA-256",
        await zip.file(f.name)!.async("arraybuffer"),
      );
      expect(
        Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, "0")).join(""),
      ).toBe(f.sha256);
      if (f.name.endsWith(".csv")) expect(contents.split("\n").length - 1).toBe(f.rows);
    }
    const rows = (await read("attainment.csv"))
      .split("\n")
      .filter((s) => s.includes(",Program,"))
      .map((s) => s.split(",").slice(4, 9).map(Number));
    expect(rows).toEqual([
      [200, 200, 200, 0, 160],
      [200, 180, 180, 20, met],
    ]);
    expect(await read("dictionary.json")).toContain("JOIN attainment");
    const html = await read("committee.html");
    expect(html).toContain(rate);
    expect(html).toContain("180/200");
    expect(html).toContain("&lt;QR&gt;");
    return m;
  }
  await reproduce(original, 162, "90.0%");
  await sql(
    "UPDATE attempt_result_items SET score_amended=1,base_score=score,base_max_score=max_score,score=10 WHERE attempt_result_id IN ('attempt-test-2026-private-163','attempt-test-2026-private-164','attempt-test-2026-private-165')",
  );
  expect((await api("research-publish", { id, revision: r.revision, prior: old.id })).status).toBe(
    409,
  );
  const revised = await preview(id);
  expect(revised.changes.join(" ")).toContain("162/180 → 165/180");
  const next = await publish(id, revised);
  expect((await reproduce(await download(next.id), 165, "91.7%")).prior).toBe(old.id);
  expect(await download(old.id)).toEqual(original);
  expect(
    (await preview(await save({ ...filter, scores: "original" }))).review.years[1].rows[0].counts
      ?.met,
  ).toBe(162);
});
it("suppresses a small fail group across every sibling and protects restricted records and archives", async () => {
  const id = await save();
  expect((await api("research-identifiers", { id })).status).toBe(403);
  await sql(
    "UPDATE attempt_result_items SET score=10 WHERE attempt_result_id LIKE 'attempt-test-2026-%' AND attempt_result_id!='attempt-test-2026-private-175'",
  );
  const r = await preview(id);
  expect(r.review.years[1].rows.every((row) => !row.counts)).toBe(true);
  expect(r.items[1]).toEqual([]);
  expect(r.activity[1]).toBeNull();
  const edition = await publish(id, r);
  const zip = await JSZip.loadAsync(await download(edition.id));
  expect(await zip.file("committee.html")!.async("string")).not.toContain("179/180");
  await sql("INSERT INTO competency_reporting_policy VALUES('tenant_local_demo',6)");
  expect((await api("research-download", { id: edition.id })).status).toBe(403);
});
it("checks local delivery time, pause and owner revocation with a safe failure log", async () => {
  const id = await save();
  const {
    questions: [q],
  } = await action<{ questions: ResearchQuestion[] }>("list");
  const schedule = { id, zone: "America/New_York", hour: 9, destination: q.owner };
  expect((await api("research-schedule", { ...schedule, destination: "external" })).status).toBe(
    400,
  );
  await action("schedule", schedule);
  await sql(
    "INSERT OR IGNORE INTO harbor_learners(id,tenant_id,display_name,created_at,updated_at) SELECT owner,tenant,'Reviewer','now','now' FROM research_questions",
  );
  await sql(
    "INSERT INTO staff_grants SELECT 'research-owner',tenant,owner,'tenant-administrator',NULL,NULL,NULL,'now' FROM research_questions",
  );
  const run = async (at: string) => {
    await deliverResearch(db, at);
    return (await action<{ questions: ResearchQuestion[] }>("list")).questions[0];
  };
  expect((await run("2027-01-04T13:59:00Z")).runs).toHaveLength(0);
  expect((await run("2027-01-04T14:00:00Z")).editions).toHaveLength(1);
  expect((await run("2027-01-04T15:00:00Z")).runs).toHaveLength(1);
  await action("pause", { id });
  expect((await run("2027-01-05T14:00:00Z")).runs).toHaveLength(1);
  await action("schedule", schedule);
  await sql("DELETE FROM staff_grants WHERE id='research-owner'");
  const stopped = await run("2027-01-06T14:00:00Z");
  expect(stopped.enabled).toBe(0);
  expect(stopped.runs[0].status).toMatch(/restore owner access/);
  expect(stopped.editions).toHaveLength(1);
});
it("distinguishes first, best and latest including a zero, pending review, enrollment changes and a makeup", async () => {
  await sql("INSERT INTO competency_reporting_policy VALUES('tenant_local_demo',1)");
  await sql(
    "UPDATE section_memberships SET status='inactive' WHERE learner_id='test-2026-private-200' AND section_id='test-program'",
  );
  await sql(
    "INSERT INTO assignment_section_targets VALUES('cross','test-2026','test-program','now')",
  );
  await extraScore("test-2026", "repeat", 1, 10);
  await extraScore("test-2026", "zero", 2, 0);
  await sql(
    "UPDATE attempt_result_items SET score=5 WHERE attempt_result_id='attempt-test-2026-private-1'",
  );
  await sql("UPDATE attempt_results SET total_score=5 WHERE id='attempt-test-2026-private-1'");
  const latest = await preview(await save());
  expect(latest.review.years[1].rows[0].counts).toMatchObject({
    enrolled: 199,
    sufficient: 180,
    met: 161,
    missing: 19,
  });
  expect(latest.activity[1]).toMatchObject({ students: 181, submissions: 183, pending: 1 });
  expect(latest.items[1].some((i) => i.exposure === "Repeat" && i.scored === 2)).toBe(true);
  expect(
    (await preview(await save({ ...filter, policy: "best" }))).review.years[1].rows[0].counts?.met,
  ).toBe(162);
  expect(
    (await preview(await save({ ...filter, policy: "first" }))).review.years[1].rows[0].counts?.met,
  ).toBe(161);
  await additionalExam("replacement", 2026);
  await extraScore("replacement", "makeup", 3, 10);
  await sql(
    `INSERT INTO exam_schedules(assignment_id,original_id,published) VALUES('replacement','test-2026','{"seats":{"test-2026-private-1":{}}}')`,
  );
  const revised = await preview(await save());
  expect(revised.review.years[1].rows[0].counts?.met).toBe(162);
  expect(revised.items[1].filter((i) => i.exposure === "Makeup")).toHaveLength(2);
});
it("keeps the same question in different versions separate and calls out changes to standard and alignment", async () => {
  const v = await publishFixture({ tenantId: "tenant_local_demo", assessmentSlug: "revised" });
  await sql(
    `UPDATE assignments SET assessment_version_id='${v.assessmentVersionId}',assessment_id='${v.assessmentId}' WHERE id='test-2026'`,
  );
  for (const t of ["attempt_entries", "result_finalizations", "attempt_results"])
    await sql(
      `UPDATE ${t} SET assessment_version_id='${v.assessmentVersionId}' WHERE assignment_id='test-2026'`,
    );
  await sql(`INSERT INTO assessment_item_standard_alignments(id,assessment_version_id,item_id,standard_id,standard_label,provider_id,metadata_json,created_at)
 SELECT 'new-'||item_id,assessment_version_id,item_id,'DATA-04','Data','engineering','{"standardVersion":"2024","identitySource":"identifier"}','now' FROM assessment_item_metadata WHERE assessment_version_id='${v.assessmentVersionId}'`);
  await sql(`INSERT INTO assessment_item_standard_alignments(id,assessment_version_id,item_id,standard_id,standard_label,provider_id,metadata_json,created_at)
 SELECT 'extra-'||item_id,assessment_version_id,item_id,'OTHER','New','engineering','{"standardVersion":"2024","identitySource":"identifier"}','now' FROM assessment_item_metadata WHERE assessment_version_id='${v.assessmentVersionId}'`);
  const f = structuredClone(filter);
  f.periods[1].threshold = 75;
  const r = await preview(await save(f));
  expect(r.review.trend).toMatch(/No trend/);
  expect(r.warnings.join(" ")).toMatch(
    /Passing standard changed.*Form composition.*Question revision boundary.*Objective mapping changed/,
  );
  expect(r.items.map((items) => items[0].scored)).toEqual([200, 180]);
});
it("checks program scope at save, delivery and download, even for approved recipients and separately granted identifiers", async () => {
  const tenant = "tenant_local_demo";
  const director = await identity(tenant),
    reader = await identity(tenant),
    foreign = await identity("other");
  await grant(director.learner.id, "tenant-administrator", null, tenant);
  await grant(foreign.learner.id, "tenant-administrator", null, "other");
  const call = (cookie: string, op: string, input: Record<string, unknown> = {}) =>
    request("/api/instructor/competency-evidence", {
      cookie,
      method: "POST",
      body: { ...input, operation: "annual-research-" + op },
    });
  const f = structuredClone(filter);
  await sql(
    `INSERT INTO institution_units(id,tenant,kind,name,parent,period) VALUES ('north','${tenant}','school','North',NULL,NULL),('south','${tenant}','school','South',NULL,NULL),('yr','${tenant}','period','Term',NULL,NULL),('eng','${tenant}','program','Engineering','north',NULL),('oth','${tenant}','program','Other','south',NULL),('test-program','${tenant}','cohort','Program','eng','yr'),('test-2025','${tenant}','cohort','Earlier','eng','yr'),('test-2026','${tenant}','cohort','Later','eng','yr'),('elsewhere','${tenant}','cohort','Other','oth','yr')`,
  );
  const user = reader.learner.id;
  await sql(
    `INSERT INTO institution_grants VALUES ('school-grant','${tenant}','${user}','south','approver',NULL,NULL,'now','director')`,
  );
  await sql(`INSERT INTO research_destinations VALUES('${tenant}','${user}','Committee')`);
  const save = { title: "Shared", filter: f };
  expect((await call(reader.cookie, "save", save)).status).toBe(400);
  const created = await call(director.cookie, "save", save);
  expect(created.status, await created.clone().text()).toBe(200);
  const { id } = await created.json<{ id: string }>();
  const job = { id, hour: 9, zone: "UTC", destination: user };
  expect((await call(director.cookie, "schedule", job)).status).toBe(400);
  await sql("UPDATE institution_grants SET scope='north' WHERE id='school-grant'");
  expect((await call(director.cookie, "schedule", job)).status).toBe(200);
  await sql(
    `INSERT INTO research_identifiers VALUES('${tenant}','${director.learner.id}','test-program','2099-01-01')`,
  );
  const records = await call(director.cookie, "identifiers", { id });
  expect(await records.text()).toContain("test-2026-private-1");
  await deliverResearch(db, "2027-06-01T09:00:00Z");
  const list = await call(reader.cookie, "list");
  expect(list.status, await list.clone().text()).toBe(200);
  const inbox = (await list.json<{ inbox: { id: string }[] }>()).inbox;
  expect(inbox).toHaveLength(1);
  const edition = { id: inbox[0].id };
  const file = await call(reader.cookie, "download", edition);
  expect(file.status).toBe(200);
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  for (const key of Object.keys(zip.files))
    expect(await zip.file(key)!.async("string")).not.toContain("private-");
  expect((await call(foreign.cookie, "download", edition)).status).toBe(403);
  await sql("UPDATE institution_grants SET scope='south' WHERE id='school-grant'");
  expect((await call(reader.cookie, "download", edition)).status).toBe(403);
  await deliverResearch(db, "2027-06-02T09:00:00Z");
  expect(
    await db.prepare("SELECT enabled FROM research_questions WHERE id=?").bind(id).first("enabled"),
  ).toBe(0);
});
it("tracks three periods and separates elapsed release time, manual responses and anonymous choice frequencies", async () => {
  await sql("INSERT INTO competency_reporting_policy VALUES('tenant_local_demo',1)");
  await sql(`INSERT INTO manual_score_entries(id,attempt_result_id,attempt_result_item_id,attempt_id,assignment_id,assessment_version_id,item_id,status,score,max_score,private_note,scored_by_role,scored_by_id,scored_at,released_at,created_at,updated_at)
 SELECT i.id,r.id,i.id,r.attempt_id,r.assignment_id,r.assessment_version_id,i.item_id,'released',i.score,i.max_score,'PRIVATE NOTE','staff','owner','2025-06-10','2025-06-11','now','now' FROM attempt_results r JOIN attempt_result_items i ON i.attempt_result_id=r.id WHERE r.assignment_id='test-2025'`);
  await sql(
    `UPDATE attempt_result_items SET score=CASE WHEN score=8 THEN 1 ELSE 0 END,max_score=1,response_summary_text=CASE WHEN score=8 THEN 'PRIVATE A' ELSE 'PRIVATE B' END WHERE attempt_result_id LIKE 'attempt-test-2025-%'`,
  );
  await additionalExam("third", 2027);
  const f = structuredClone(filter);
  f.periods.push({ ...f.periods[1], from: "2027-01-01", to: "2027-12-31", assignments: ["third"] });
  const r = await preview(await save(f));
  expect(r.review.years[2].rows[0].counts).toMatchObject({
    enrolled: 200,
    missing: 200,
    met: 0,
    percent: null,
  });
  expect(r.activity[0]).toMatchObject({ manual: 400, hours: 24 });
  expect(r.items[0][0]).toMatchObject({
    difficulty: 0.8,
    discrimination: 1,
    distribution: [160, 40],
  });
  expect(JSON.stringify(r)).not.toContain("PRIVATE");
});
