import { env, exports as workers } from "cloudflare:workers";
import { beforeEach, expect, it, vi } from "vitest";
import type { AdvisingHome, Queue, Rule, StudentCase } from "@harbor/attempt-protocol";
import {
  ensureLearnerIdentity,
  createHarborSession,
  buildSessionCookieHeader,
} from "../src/routes/auth/session";
import {
  createAssignedAttempt,
  publishFixture,
  postJson,
  getJson,
  resetBindings,
  seedAuthoritativeResult,
  getTestEnv,
} from "./history-fixture";
import { match } from "../src/advising/rules";
import { evaluate } from "../src/results/standard";
const { HARBOR_DB: db } = getTestEnv();
const tenant = "tenant_local_demo",
  program = "engineering";
function day(ago: number) {
  return new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10);
}
const sql = (q: string, ...args: unknown[]) =>
  db
    .prepare(q)
    .bind(...args)
    .run();
async function person(subject: string, tenantId = tenant) {
  const options = {
    db,
    tenantId,
    providerKind: "institutional-sso" as const,
    issuer: "https://example.edu",
    subject,
    displayName: subject,
  };
  const learner = await ensureLearnerIdentity(options);
  const session = await createHarborSession({ ...options, learner });
  const cookie = await buildSessionCookieHeader(
    session.id,
    env.BOOTSTRAP_SIGNING_SECRET,
    session.expiresAt,
  );
  async function api<T = Queue>(action: string, input: Record<string, unknown> = {}, status = 200) {
    const response = await workers.default.fetch(
      new Request("https://harbor.local/api/advising", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ program, action, ...input }),
      }),
    );
    const text = await response.text();
    expect(response.status, text.slice(0, 200)).toBe(status);
    return JSON.parse(text) as T;
  }
  return { id: learner.id, api };
}
async function setup() {
  const lead = await person("Lead"),
    advisor = await person("Advisor"),
    jamie = await person("Jamie"),
    lee = await person("Lee");
  await sql(
    "INSERT INTO sections VALUES(?,?,'sis','eng','Engineering','now','now')",
    program,
    tenant,
  );
  for (const student of [jamie, lee])
    await sql(
      "INSERT INTO section_memberships VALUES(?,?,?,'learner','active','now','now')",
      crypto.randomUUID(),
      program,
      student.id,
    );
  await sql(
    "INSERT INTO advising_staff VALUES(?,?,'lead'),(?,?,'advisor')",
    program,
    lead.id,
    program,
    advisor.id,
  );
  return { lead, advisor, jamie, lee };
}
async function course(id: string, ago: number, edition = "2026") {
  const { assessmentId, assessmentVersionId: v } = await publishFixture({
    tenantId: tenant,
    assessmentSlug: id,
  });
  const created = await postJson("/internal/assignments", {
    assignmentId: id,
    assessmentId,
    assessmentVersionId: v,
    title: id,
    actor: { role: "instructor", actorId: "staff" },
    policySnapshot: {
      availableFrom: null,
      availableUntil: null,
      reportingTimezone: "UTC",
      maxAttempts: 2,
      timeLimitSeconds: 1800,
      gracePeriodSeconds: 0,
      navigationMode: "free",
      standaloneAllowed: true,
      iframeAllowed: false,
      allowedEmbedOrigins: [],
      secureBrowserRequired: false,
      secureBrowserProviderHint: null,
      proctoringProvider: null,
    },
    targets: [],
  });
  expect(created.status, await created.text()).toBe(201);
  await sql("INSERT INTO advising_courses VALUES(?,?,?)", program, id, day(ago));
  await sql(
    "INSERT INTO assignment_section_targets VALUES(?,?,?,'now')",
    crypto.randomUUID(),
    id,
    program,
  );
  const item = await db
    .prepare("SELECT item_id FROM assessment_item_metadata WHERE assessment_version_id=? LIMIT 1")
    .bind(v)
    .first<string>("item_id");
  expect(item).toBeTruthy();
  await sql(
    "INSERT INTO assessment_item_standard_alignments(id,assessment_version_id,item_id,standard_id,standard_label,provider_id,metadata_json,created_at) VALUES(?,?,?,'interpret','Data interpretation','engineering',?,'now')",
    crypto.randomUUID(),
    v,
    item,
    JSON.stringify({ standardVersion: edition }),
  );
  return async (learnerId: string, total: number, skill: number) => {
    const { attemptId } = await createAssignedAttempt({
      assignmentId: id,
      assessmentVersionId: v,
      learnerId,
      displayName: "Student",
    });
    const submittedAt = day(ago) + "T12:00:00.000Z";
    await seedAuthoritativeResult({
      attemptId,
      assignmentId: id,
      assessmentVersionId: v,
      totalScore: total,
      maxScore: 100,
      submittedAt,
    });
    const result = await db
      .prepare("SELECT id FROM attempt_results WHERE attempt_id=?")
      .bind(attemptId)
      .first<string>("id");
    await sql(
      "INSERT INTO attempt_result_items(id,attempt_result_id,item_id,answered,score,max_score,created_at) VALUES(?,?,?,1,?,100,?)",
      crypto.randomUUID(),
      result,
      item,
      skill,
      submittedAt,
    );
    const decision = evaluate(
      {
        edition: "standard-1",
        rules: [{ label: "Exam", unit: "percent", value: "70", ids: ["exam"] }],
      },
      [{ item_id: "exam", score: total, max_score: 100 }],
      0,
    );
    const event = await sql(
      "INSERT INTO exam_review_events(assignment_id,assessment_version_id,actor_json,created_at,action_json,attempt_count,revision_count) VALUES(?,?,'{}',?,'{}',1,0)",
      id,
      v,
      submittedAt,
    );
    await sql(
      "INSERT INTO performance_reports VALUES(?,?,?,?,?,'{}',X'00')",
      result,
      id,
      event.meta.last_row_id,
      event.meta.last_row_id,
      "lead",
    );
    await sql(
      "INSERT INTO standard_releases VALUES(?,?,?,?)",
      result,
      result,
      JSON.stringify(decision),
      submittedAt,
    );
    return result!;
  };
}
const standard: Rule = {
  kind: "Standard",
  count: 2,
  minimum: 1,
  missing: "Break",
  days: 30,
  competency: "",
  threshold: 80,
};
beforeEach(async () => {
  await resetBindings();
  await sql("DELETE FROM sections WHERE id IN ('engineering','arts')");
});
it("uses Jamie's exact observations for preview and outreach, then preserves the original reason through correction and reversal", async () => {
  const { lead, advisor, jamie } = await setup();
  const ids: string[] = [];
  for (const [i, exam, skill] of [
    [4, 86, 84],
    [3, 79, 78],
    [2, 73, 71],
    [1, 68, 62],
  ]) {
    ids.push(await (await course("course-" + i, i))(jamie.id, exam, skill));
  }
  const q = await lead.api("queue"),
    competency = q.skills[0].id;
  const rule = { ...standard, kind: "Competency", competency, count: 3 };
  expect(await lead.api("preview", { rule: standard })).toEqual([]);
  const preview = await lead.api<StudentCase[]>("preview", { rule });
  expect(preview.map((s) => s.id)).toEqual([jamie.id]);
  expect(preview[0].reasons[0].evidence.map((e) => e.skills[competency].earned)).toEqual([
    78, 71, 62,
  ]);
  expect((await advisor.api("queue")).rules).toHaveLength(0);
  await lead.api("enable", { rule });
  await lead.api("enable", { rule: standard });
  const read = async () => (await advisor.api("queue")).students.find((s) => s.id === jamie.id)!;
  const student = await read();
  expect(student.reasons).toEqual(preview[0].reasons);
  expect(student.timeline.slice(1)).toEqual(student.reasons[0].evidence);
  expect(student.timeline.map((p) => p.decision?.state)).toEqual([
    "Meets",
    "Meets",
    "Meets",
    "Below",
  ]);
  const action = { learner: jamie.id, due: day(-1), owner: advisor.id, note: "Arrange tutoring" };
  await advisor.api("Acknowledge", action);
  async function revise(revision: number, points: number) {
    await sql("UPDATE attempt_result_items SET score=? WHERE attempt_result_id=?", points, ids[2]);
    await sql(
      "INSERT INTO result_score_revisions(id,attempt_result_id,attempt_id,assignment_id,revision_number,amendment_ids_json,reason,created_by_role,created_by_id,created_at) SELECT ?,id,attempt_id,assignment_id,?,'[]','Correction','instructor','staff','now' FROM attempt_results WHERE id=?",
      crypto.randomUUID(),
      revision,
      ids[2],
    );
  }
  await revise(1, 81);
  const corrected = await read();
  expect(corrected.reasons).toEqual([]);
  expect(corrected.status).toBe("Acknowledged");
  expect(corrected.history[0].evidence).toEqual(student.reasons);
  expect(corrected.timeline[2]).toMatchObject({
    revision: 1,
    skills: { [competency]: { earned: 81 } },
  });
  expect(corrected.timeline[2].decision).toBeUndefined();
  expect(await lead.api("preview", { rule })).toEqual([]);
  await advisor.api("Close", { ...action, note: "No further work" });
  expect((await read()).status).toBe("Closed");
  await revise(2, 71);
  const reversed = await read();
  expect(reversed.status).toBe("New");
  expect(reversed.history[0].note).toBe("No further work");
  expect(reversed.reasons[0].evidence[1].revision).toBe(2);
  await sql("DELETE FROM advising_courses WHERE assignment='course-2'");
  const withdrawn = await read();
  expect(JSON.stringify(withdrawn)).not.toContain(ids[2]);
  await advisor.api("source", { learner: jamie.id, result: ids[2] }, 403);
});

it("keeps a real zero, skips excluded work and separates missing, short, stale and differently versioned evidence", async () => {
  const { lead, jamie } = await setup();
  await (
    await course("one", 5)
  )(jamie.id, 30, 0);
  await course("missing", 4);
  await (
    await course("other", 3, "2025")
  )(jamie.id, 79, 1);
  const excluded = await (await course("excluded", 2))(jamie.id, 60, 0);
  await sql("UPDATE attempt_results SET max_score=0 WHERE id=?", excluded);
  await (
    await course("two", 1)
  )(jamie.id, 75, 79);
  const data = await lead.api("queue");
  const skill = data.skills.find((p) => p.name.includes("2026"))!;
  const rule = { ...standard, kind: "Competency", competency: skill.id, missing: "Skip" };
  const preview = (override: Partial<Rule>) =>
    lead.api<StudentCase[]>("preview", { rule: { ...rule, ...override } });
  const timeline = data.students.find((s) => s.id === jamie.id)!.timeline;
  expect(timeline.map((p) => p.status)).toEqual([
    "Released",
    "Missing",
    "Released",
    "Excluded",
    "Released",
  ]);
  expect(timeline[1].total).toBeUndefined();
  expect((await preview({}))[0].reasons[0].evidence.map((p) => p.title)).toEqual(["one", "two"]);
  for (const settings of [
    { days: 5 },
    { minimum: 2 },
    { count: 3 },
    { missing: "Break" as const },
    { threshold: 79 },
  ])
    expect(await preview(settings)).toEqual([]);
  await lead.api("enable", { rule: { ...rule, competency: "Data interpretation" } }, 400);
  await lead.api("preview", { rule: { ...rule, count: 0 } }, 400);
});
it("replaces one learner's original with the approved makeup and never counts two failures for it", async () => {
  const { lead, jamie, lee } = await setup();
  const original = await course("first", 3),
    makeup = await course("replacement", 2);
  await original(jamie.id, 64, 60);
  await original(lee.id, 62, 65);
  await makeup(jamie.id, 69, 79);
  await sql(
    "INSERT INTO exam_schedules(assignment_id,original_id,published) VALUES('replacement','first',?)",
    JSON.stringify({ seats: { [jamie.id]: {} } }),
  );
  const data = await lead.api("queue");
  expect(data.students.find((s) => s.id === jamie.id)?.timeline.map((p) => p.status)).toEqual([
    "Superseded",
    "Released",
  ]);
  expect(data.students.find((s) => s.id === lee.id)?.timeline.map((p) => p.title)).toEqual([
    "first",
  ]);
  expect(await lead.api("preview", { rule: standard })).toEqual([]);
  await (
    await course("second", 1)
  )(jamie.id, 66, 74);
  const match = await lead.api<StudentCase[]>("preview", { rule: standard });
  expect(match[0].reasons[0].evidence.map((e) => e.title)).toEqual(["replacement", "second"]);
});
it("tracks who changed when the queue size stays the same, including two independent plans and owner assignments", async () => {
  const { lead, advisor, jamie, lee } = await setup();
  for (const [id, who, age] of [
    ["a", jamie.id, 6],
    ["b", jamie.id, 8],
    ["c", lee.id, 5],
  ] as const) {
    await sql(
      "INSERT INTO advising_plans VALUES(?,?,?,?,'https://example.edu/plan',?,NULL)",
      program,
      who,
      id,
      id,
      day(age),
    );
  }
  await lead.api("enable", { rule: { kind: "Overdue", days: 6 } });
  const active = async () =>
    (await advisor.api("queue")).students.filter(
      (s) => !["Monitoring", "Closed"].includes(s.status),
    );
  const first = await active();
  expect(first.map((s) => s.id)).toEqual([jamie.id]);
  expect(first[0].reasons.map((r) => r.plan?.id)).toEqual(["b", "a"]);
  await advisor.api("Refer", { learner: jamie.id, owner: lead.id, due: day(-2), note: "Tutor" });
  await sql("UPDATE advising_plans SET verified=? WHERE learner=?", day(0), jamie.id);
  await sql("UPDATE advising_plans SET due=? WHERE learner=?", day(7), lee.id);
  await advisor.api("Close", {
    learner: jamie.id,
    owner: lead.id,
    due: day(0),
    note: "Tutor verified both plans",
  });
  await advisor.api("Follow up", {
    learner: lee.id,
    owner: advisor.id,
    due: day(-3),
    note: "Reminder",
  });
  const second = await active();
  expect(second.map((s) => s.id)).toEqual([lee.id]);
  expect(second[0].history[0].owner).toBe(advisor.id);
  expect(second[0].reasons.map((r) => r.plan?.id)).toEqual(["c"]);
  expect(
    (await advisor.api("queue")).students.find((s) => s.id === jamie.id)?.history[1].owner,
  ).toBe(lead.id);
});
it("scopes source results, plan links, private notes and completion to real sessions; denies general staff and other programs", async () => {
  const { lead, advisor, jamie, lee } = await setup();
  const instructor = await person("Instructor"),
    outside = await person("Outside"),
    foreign = await person("Foreign", "other");
  await sql(
    "INSERT INTO staff_grants VALUES('general',?,?,'assessment-manager',NULL,NULL,NULL,'now')",
    tenant,
    instructor.id,
  );
  await sql("INSERT INTO sections VALUES('arts',?,'sis','arts','Arts','now','now')", tenant);
  await sql(
    "INSERT INTO advising_staff VALUES('arts',?,'lead'),(?,?,'advisor')",
    outside.id,
    program,
    foreign.id,
  );
  const graded = await (await course("public", 2))(jamie.id, 74, 74);
  const hidden = await (await course("pending", 1))(jamie.id, 99, 99);
  await sql("UPDATE attempt_results SET status='pending' WHERE id=?", hidden);
  expect(JSON.stringify(await advisor.api("queue"))).not.toContain(hidden);
  await advisor.api("source", { learner: jamie.id, result: hidden }, 403);
  await advisor.api("source", { learner: lee.id, result: graded }, 403);
  expect(await advisor.api("source", { learner: jamie.id, result: graded })).toMatchObject({
    total: { earned: 74 },
  });
  await advisor.api("enable", { rule: standard }, 403);
  await advisor.api("preview", { rule: standard }, 403);
  await sql(
    "INSERT INTO advising_plans VALUES(?,?,'lab','Lab','https://example.edu/plan',?,NULL)",
    program,
    jamie.id,
    day(3),
  );
  const body = {
    learner: jamie.id,
    note: "Confidential referral",
    instructions: "Meet the tutor",
    due: day(-1),
    owner: advisor.id,
    plan: "lab",
  };
  await advisor.api("Release", { ...body, learner: lee.id }, 403);
  await advisor.api("Release", { ...body, owner: outside.id }, 403);
  await advisor.api("Follow up", body);
  expect((await jamie.api<AdvisingHome>("home")).tasks).toEqual([]);
  await advisor.api("Release", body);
  await advisor.api("Release", body, 400);
  for (const who of [jamie, instructor, outside, foreign]) {
    await who.api("queue", {}, 403);
    await who.api("source", { learner: jamie.id, result: graded }, 403);
    await who.api("export", {}, 403);
  }
  const tasks = await jamie.api<AdvisingHome>("home");
  expect(tasks.tasks).toHaveLength(1);
  expect(JSON.stringify(tasks)).not.toContain("Confidential");
  expect(tasks.tasks[0]).toMatchObject({ instructions: body.instructions, plan: { id: "lab" } });
  const id = tasks.tasks[0].id;
  await lee.api("complete", { id }, 403);
  await jamie.api("complete", { id });
  const q = await lead.api("queue");
  const s = q.students.find((s) => s.id === jamie.id)!;
  expect(s.history[0].completed).toBeTruthy();
  expect(s.history[0].note).toBe(body.note);
  expect(s.plans[0].verified).toBeNull();
  const { csv } = await advisor.api<{ csv: string }>("export");
  expect(csv).toContain(jamie.id);
  for (const secret of [body.note, body.instructions, lee.id, hidden, graded, "example.edu/plan"])
    expect(csv).not.toContain(secret);
  await sql("UPDATE section_memberships SET status='inactive' WHERE learner_id=?", jamie.id);
  expect((await jamie.api<AdvisingHome>("home")).tasks).toEqual([]);
  expect(JSON.stringify(await advisor.api("queue"))).not.toContain(body.note);
  await sql("DELETE FROM advising_staff WHERE actor=?", advisor.id);
  await advisor.api("queue", {}, 403);
});

it("compares fractional points before rounding, and does not expose a superseded standard as current", async () => {
  const { lead, jamie } = await setup();
  const id = await (await course("decimal", 2))(jamie.id, 69, 79);
  const competency = (await lead.api("queue")).skills[0].id;
  const rule = { ...standard, kind: "Competency", count: 1, competency };
  await sql(
    "UPDATE attempt_result_items SET score=0.24,max_score=0.3 WHERE attempt_result_id=?",
    id,
  );
  expect(await lead.api("preview", { rule })).toEqual([]);
  await sql("UPDATE attempt_result_items SET score=0.239999 WHERE attempt_result_id=?", id);
  expect(await lead.api("preview", { rule })).toHaveLength(1);
  await sql("DELETE FROM standard_releases WHERE result_id=?", id);
  expect(await lead.api("preview", { rule: { ...standard, count: 1 } })).toEqual([]);
});

// A previously published exam, with the same task assigned for two missed requirements.
async function publishedTask(id: string, learner: string, check?: string) {
  const submit = await course(id, 6);
  const result = await submit(learner, 65, 65);
  const activity = {
    title: "Safety",
    why: "Practice",
    action: "Show lab setup",
    contact: "Lab office",
    verifier: "Observer",
    retry: "Book a review",
    criteria: "Confidential rubric",
    resource: "https://example.edu/lab",
    days: 7,
    check,
  };
  const edition = "standard-1";
  const decision = evaluate(
    {
      edition,
      rules: ["Safety", "Equipment"].map((label) => ({
        label,
        unit: "points" as const,
        value: "70",
        ids: ["exam"],
      })),
    },
    [{ item_id: "exam", score: 65, max_score: 100 }],
    0,
  );
  await sql(
    "UPDATE standard_releases SET snapshot=? WHERE result_id=?",
    JSON.stringify(decision),
    result,
  );
  await sql(
    "INSERT INTO standard_decisions SELECT result_id,0,snapshot,released_at,? FROM standard_releases WHERE result_id=?",
    edition,
    result,
  );
  await sql(
    "UPDATE assessment_item_metadata SET metadata_json=json_set(metadata_json,'$.passingStandard',json(?)) WHERE assessment_version_id=(SELECT assessment_version_id FROM assignments WHERE id=?)",
    JSON.stringify({ edition }),
    id,
  );
  await publishPlan(id, {
    followUp: { edition, tasks: [0, 1].map((index) => ({ index, activity })) },
  });
  const path = "/api/instructor/assignments/" + id + "/follow-up";
  const list = async () =>
    (await getJson(path)).json<import("@harbor/attempt-protocol").Worklist>();
  const row = (await list()).rows[0];
  expect(row.indices).toEqual([0, 1]);
  const act = async (action: string, extra: object = {}) => {
    const r = await postJson(path, { key: row.key, learner, action, due: day(-2), ...extra });
    expect(r.status, await r.clone().text()).toBe(200);
  };
  return { act, list };
}
async function publishPlan(id: string, payload: object) {
  await sql(
    `INSERT INTO qflow_publish_requests(id,tenant_id,qflow_tenant_id,qflow_assessment_id,assessment_slug,package_url,package_name,export_format,request_sha256,package_sha256,package_size_bytes,assessment_id,assessment_version_id,status,payload_json,fetched_at,created_at,updated_at)
 SELECT ?,?,'sample',a.id,a.id,'https://example.edu/file','sample','qti','r','p',1,a.assessment_id,a.assessment_version_id,'complete',?,'now','now','now' FROM assignments a WHERE a.id=?`,
    crypto.randomUUID(),
    tenant,
    JSON.stringify(payload),
    id,
  );
}
it("resolves makeup seats and duplicate course titles once per student and reconciles legacy releases only by explicit choice", async () => {
  const { lead, advisor, jamie, lee } = await setup();
  const home = async () => (await jamie.api<AdvisingHome>("home")).followUp;
  await course("original", 8);
  const makeup = await publishedTask("late", jamie.id);
  await sql(
    "INSERT INTO exam_schedules(assignment_id,original_id,published) VALUES('late','original',?)",
    JSON.stringify({ seats: { [jamie.id]: {} } }),
  );
  await sql("INSERT INTO sections VALUES('arts',?,'sis','arts','Arts','now','now')", tenant);
  await sql(
    "INSERT INTO section_memberships VALUES('arts-member','arts',?,'student','active','now','now')",
    jamie.id,
  );
  await sql("INSERT INTO advising_staff VALUES('arts',?,'lead')", lead.id);
  await sql("INSERT INTO advising_courses VALUES('arts','original',?)", day(10));
  await sql(
    "INSERT INTO advising_plans VALUES(?,?,?,'Safety',?, ?,NULL)",
    program,
    jamie.id,
    "import",
    "https://example.edu/lab",
    day(3),
  );
  await sql(
    "INSERT INTO advising_plans VALUES(?,?,?,'Safety',?, ?,NULL)",
    program,
    jamie.id,
    "other",
    "https://example.edu/distinct",
    day(-2),
  );
  await lead.api("Release", {
    learner: jamie.id,
    owner: advisor.id,
    due: day(3),
    plan: "import",
    instructions: "Original instructions",
    note: "Private history",
  });
  expect(await home()).toEqual([]);
  await makeup.act("Release");
  const [first] = await home();
  const detail = await jamie.api<import("@harbor/attempt-protocol").TaskDetail>("detail", {
    id: first.id,
  });
  expect(detail.instructions.reasons).toEqual(["Safety", "Equipment"]);
  expect((await lead.api("queue")).legacy?.map((x) => x.status)).toEqual(["Matched", "Unmatched"]);
  const second = await publishedTask("materials", jamie.id);
  await second.act("Release", { due: day(-4) });
  expect((await home()).map((x) => x.course)).toEqual(["late", "materials"]);
  const queue = await lead.api("queue");
  expect(queue.legacy?.map((x) => x.status)).toEqual(["Ambiguous", "Unmatched"]);
  expect((await lead.api("queue", { program: "arts" })).students[0].plans).toHaveLength(1);
  const link = { learner: jamie.id, plan: "import", target: "exam:" + first.id };
  await advisor.api("linkPlan", link, 403);
  await lead.api("linkPlan", { ...link, learner: lee.id }, 403);
  await lead.api("linkPlan", link);
  await lead.api("linkPlan", link);
  expect((await jamie.api<AdvisingHome>("home")).tasks).toEqual([]);
  const data = (await advisor.api("queue")).students.find((s) => s.id === jamie.id)!;
  expect(data.plans).toHaveLength(3);
  expect(data.history).toMatchObject([{ note: "Private history", plan: { id: "import" } }]);
  expect(JSON.stringify(data.plans)).not.toContain("Confidential");
  expect(await home()).toHaveLength(2);
  await sql("DELETE FROM advising_staff WHERE actor=?", advisor.id);
  for (const action of ["queue", "export", "source", "linkPlan"])
    await advisor.api(action, link, 403);
  await sql("DELETE FROM assignment_section_targets WHERE assignment_id='original'");
  expect((await home()).map((x) => x.course)).toEqual(["materials"]);
  for (const action of ["print", "detail", "acknowledgeTask"])
    await jamie.api(action, { id: first.id, message: detail.message }, 403);
  expect((await lead.api("queue", { program: "arts" })).students[0].plans).toEqual([]);
});

it("keeps a 3 of 5 check open, suspends a pending retry, verifies a released 4, then pauses on correction", async ({
  onTestFinished,
}) => {
  const { lead, jamie } = await setup();
  const take = await course("check", 3);
  await publishPlan("check", {});
  const version = await db
    .prepare("SELECT assessment_version_id FROM assignments WHERE id='check'")
    .first<string>("assessment_version_id");
  const exam = await publishedTask("final", jamie.id, version!);
  await exam.act("Release", { assignment: "check" });
  await lead.api("enable", { rule: { kind: "Overdue", days: 1 } });
  const task = (await jamie.api<AdvisingHome>("home")).followUp[0];
  async function verify(status: string, group: string, count: number) {
    const faculty = (await exam.list()).rows[0];
    const student = (await jamie.api<AdvisingHome>("home")).followUp;
    const detail = await jamie.api<import("@harbor/attempt-protocol").TaskDetail>("print", {
      id: task.id,
    });
    const advised = (await lead.api("queue")).students.find((s) => s.id === jamie.id)!;
    expect(faculty.status).toBe(status);
    expect(student).toMatchObject([{ group, overdue: count === 1 }]);
    expect(detail.instructions.status).toBe(student[0].status);
    expect(advised.plans[0].exam?.status).toBe(student[0].status);
    expect(advised.reasons).toHaveLength(count);
    expect(JSON.stringify(detail)).not.toMatch(/Confidential|earned|score|criteria/);
    return detail;
  }
  expect((await verify("Open", "Open", 0)).checkAssignment).toBe("check");
  const score = async (result: string, value: number, revision = 0) => {
    const decision = evaluate(
      { edition: "check", rules: [{ label: "Pass", unit: "points", value: "4", ids: ["item"] }] },
      [{ item_id: "item", score: value, max_score: 5 }],
      revision,
    );
    await sql(
      "UPDATE attempt_results SET total_score=?,max_score=5,status='complete' WHERE id=?",
      value,
      result,
    );
    await sql(
      "INSERT INTO standard_decisions VALUES(?,?,?,?,'check')",
      result,
      revision,
      JSON.stringify(decision),
      day(0),
    );
    await sql(
      "UPDATE standard_releases SET snapshot=? WHERE result_id=?",
      JSON.stringify(decision),
      result,
    );
  };
  const failed = await take(jamie.id, 3, 3);
  await score(failed, 3);
  await verify("Review attempt", "Paused", 0);
  await exam.act("Record check", { next: "Repeat in lab" });
  await verify("Needs another attempt", "Open", 0);
  const retry = await take(jamie.id, 4, 4);
  await sql("UPDATE attempt_results SET status='pending',submitted_at=? WHERE id=?", day(0), retry);
  await verify("Review check", "Paused", 0);
  await score(retry, 4);
  await verify("Review check", "Paused", 0);
  await exam.act("Record check", { reason: "Second attempt" });
  await verify("Verified", "Past", 0);
  await score(retry, 3, 1);
  await verify("Review check", "Paused", 0);
  await exam.act("Record check", { reason: "Regraded", next: "New demonstration" });
  const later = day(-4);
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  vi.setSystemTime(new Date(later));
  const again = await person("Jamie");
  expect((await again.api<AdvisingHome>("home")).followUp[0].overdue).toBe(true);
  expect(
    (await (await person("Lead")).api("queue")).students.find((s) => s.id === jamie.id)?.reasons,
  ).toHaveLength(1);
});
it("waits for campus midnight on both 23- and 25-hour days", async () => {
  const { lead, jamie } = await setup();
  const exam = await publishedTask("dst", jamie.id);
  await exam.act("Release");
  const student = (await lead.api("queue")).students.find((s) => s.id === jamie.id)!;
  const plan = student.plans[0];
  plan.exam!.zone = "America/New_York";
  const flags = (now: string) =>
    match(student, { ...standard, kind: "Overdue", days: 1 }, new Map(), now);
  plan.due = "2026-03-08";
  expect(flags("2026-03-09T03:59:59Z")).toHaveLength(0);
  expect(flags("2026-03-09T04:00:00Z")).toHaveLength(1);
  plan.due = "2026-11-01";
  expect(flags("2026-11-02T04:59:59Z")).toHaveLength(0);
  expect(flags("2026-11-02T05:00:00Z")).toHaveLength(1);
});
