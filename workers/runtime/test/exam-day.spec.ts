import { applyD1Migrations, env } from "cloudflare:test";
import { it, beforeEach, expect } from "vitest";
import { dayTotals, type DayView, type Watch } from "@harbor/attempt-protocol";
import { assignment, identity, grant, request } from "./assigned-fixture";
const db = env.HARBOR_DB,
  day = "2026-03-15",
  tenant = "tenant_auth",
  at = day + "T13:00:00.000Z";
const call = (cookie: string, kind = "View", fields: Record<string, unknown> = {}) =>
  request("/api/institution/day", { method: "POST", cookie, body: { kind, day, ...fields } });
async function read(cookie: string) {
  const response = await call(cookie);
  expect(response.status, await response.clone().text()).toBe(200);
  return response.json<DayView>();
}
async function lead(t = tenant) {
  const p = await identity(t);
  await grant(p.learner.id, "tenant-administrator", null, t);
  return p;
}
beforeEach(async () => {
  await applyD1Migrations(db, env.TEST_MIGRATIONS);
  await db.exec("DELETE FROM day_editions; DELETE FROM exam_schedules;");
});
async function room(n: number, ids: string[], supervisors: string[] = []) {
  const { assignmentId: exam, assessmentVersionId: version } = await assignment();
  const name = "Hall " + (n % 6),
    zone = "America/New_York";
  const seats = Object.fromEntries(
    ids.map((id) => [
      id,
      {
        name,
        zone,
        opens: at,
        close: day + "T17:00:00Z",
        lastStart: day + "T15:00:00Z",
        mode: "on-site",
        seconds: 3600,
        software: "",
        instructions: "SENSITIVE",
      },
    ]),
  );
  const plan = { rooms: [{ name, supervisors, learners: ids }], zone };
  await db
    .prepare("INSERT INTO exam_schedules(assignment_id,published) VALUES(?,?)")
    .bind(exam, JSON.stringify({ seats, plan, version }))
    .run();
  return { exam, room: name, version };
}
async function starts(exam: string, version: string, ids: string[]) {
  await db
    .prepare(`INSERT INTO attempt_entries(id,assignment_id,assessment_version_id,launch_mode,actor_kind,actor_id,delivery_policy_snapshot,manifest_object_key,current_item_id,current_item_href,created_at)
 SELECT ?1||value,?1,?2,'institutional-sso','student-learner',value,'{}','test','q','q.xml',?3 FROM json_each(?4)`)
    .bind(exam, version, at, JSON.stringify(ids))
    .run();
}
async function ticket(exam: string, learner: string, id: string) {
  await db
    .prepare(
      "INSERT INTO support_cases(id,tenant,assignment,learner,room,symptom,urgency,team,opened,updated,waiting) VALUES(?,?,?,?,'Hall 0','SENSITIVE','High','Desk',?,?,?)",
    )
    .bind(id, tenant, exam, learner, at, at, at)
    .run();
}
it("reconciles twelve exams in six halls without counting flags as seats or a second sitting as a new person", async () => {
  const admin = await lead();
  await db
    .prepare(
      "WITH RECURSIVE n(x) AS (SELECT 0 UNION ALL SELECT x+1 FROM n WHERE x<1198) INSERT INTO harbor_learners SELECT 'p-'||x,?,'Person '||x,'SENSITIVE',?,? FROM n",
    )
    .bind(tenant, at, at)
    .run();
  const exams = [];
  for (let n = 0; n < 12; n++) {
    const ids = Array.from({ length: 100 }, (_, i) => "p-" + Math.min(1198, n * 100 + i));
    if (n === 11) ids[99] = "p-99";
    const r = await room(n, ids);
    exams.push(r.exam);
    await starts(r.exam, r.version, ids.slice(n === 0 ? 14 : n === 1 ? 3 : 0));
  }
  const exam = exams[0]!;
  await db
    .prepare(
      "INSERT INTO exam_signals SELECT id,?,0,0 FROM attempt_entries WHERE assignment_id IN (SELECT value FROM json_each(?))",
    )
    .bind(new Date().toISOString(), JSON.stringify(exams))
    .run();
  for (let n = 14; n <= 20; n++)
    await db
      .prepare("INSERT OR REPLACE INTO exam_signals VALUES(?,?,0,?)")
      .bind(exam + "p-" + n, n <= 17 ? at : new Date().toISOString(), Number(n > 17))
      .run();
  await ticket(exam, "p-14", "desk-1");
  await ticket(exam, "p-21", "desk-2");
  const start = performance.now();
  const data = await read(admin.cookie);
  const latency = performance.now() - start;
  const seats = data.rooms.flatMap((r) => r.seats);
  expect(new Set(data.rooms.map((r) => r.room)).size).toBe(6);
  expect(dayTotals(seats)).toMatchObject({
    people: 1199,
    expected: 1200,
    started: 1183,
    waiting: 17,
    cases: 2,
    interrupted: 4,
    finishes: 3,
    attention: 25,
  });
  expect(
    seats.filter(
      (s) =>
        s.flags.includes("Start due") && data.rooms.find((r) => r.exam === exam)?.seats.includes(s),
    ),
  ).toHaveLength(14);
  expect(seats.find((s) => s.learner === "p-14")?.flags).toEqual(["Stale", "Support"]);
  expect(JSON.stringify(data)).not.toContain("SENSITIVE");
  console.info("Local synthetic 1200 seats including drill-down", Math.round(latency), "ms");
}, 30000);
it("restricts delegated coordination and keeps a room escalation separate from the individual case", async () => {
  const admin = await lead(),
    other = await lead("tenant_other"),
    coordinator = await identity(),
    invigilator = await identity(),
    student = await identity();
  const learner = student.learner.id;
  const r = await room(0, [learner], [invigilator.learner.id, "expired"]);
  const second = await room(1, [learner]);
  await grant(invigilator.learner.id, "invigilator", r.exam);
  await db.exec(
    "INSERT INTO institution_units(id,tenant,kind,name) VALUES ('school','tenant_auth','school','North'),('term','tenant_auth','period','Spring'); INSERT INTO institution_units(id,tenant,kind,name,parent,period) VALUES ('course','tenant_auth','course','History','school','term');",
  );
  await db.prepare("INSERT INTO institution_exams VALUES(?,'course',?)").bind(r.exam, day).run();
  await db
    .prepare("INSERT INTO institution_grants VALUES('delegate',?, ?,?,'coordinator',NULL,NULL,?,?)")
    .bind(tenant, coordinator.learner.id, r.exam, at, admin.learner.id)
    .run();
  await ticket(r.exam, learner, "case-a");
  await ticket(second.exam, learner, "case-b");
  expect((await read(other.cookie)).rooms).toHaveLength(0);
  expect((await call(student.cookie)).status).toBe(403);
  const cookie = coordinator.cookie;
  expect((await read(cookie)).rooms.map((r) => r.school)).toEqual(["North"]);
  expect((await call(cookie, "Open", second)).status).toBe(403);
  expect((await call(cookie, "Deferred", { ...r, learner, reference: "A-1" })).status).toBe(403);
  const open = await call(cookie, "Open", {
    ...r,
    category: "Sign-in",
    owner: coordinator.learner.id,
    task: "Monitor room",
  });
  expect(open.status, await open.clone().text()).toBe(200);
  const incident = (await read(cookie)).rooms[0]!.incidents[0]!.id;
  const info = { ...r, incident, message: "Send a technician to the room" };
  expect((await call(cookie, "Link", { ...info, ticket: "case-b" })).status).toBe(400);
  expect((await call(cookie, "Link", { ...info, ticket: "case-a" })).status).toBe(200);
  const preview = await (await call(cookie, "Preview", info)).json<{ token: string }>();
  expect((await call(cookie, "Notify", info)).status).toBe(409);
  expect((await call(cookie, "Notify", { ...info, ...preview })).status).toBe(200);
  const notices = (await read(cookie)).rooms[0]!.incidents[0]!.notices;
  expect(notices.filter((n) => n.failed).map((n) => n.recipient)).toEqual(["expired"]);
  const route = "/api/instructor/assignments/" + r.exam + "/supervision";
  await db
    .prepare("INSERT INTO assignment_learner_targets VALUES(?,?,?,?)")
    .bind("link", r.exam, learner, at)
    .run();
  const watch = await request(route, { cookie: invigilator.cookie });
  expect(watch.status, await watch.clone().text()).toBe(200);
  const alerts = (await watch.json<Watch>()).notices!;
  expect(alerts).toHaveLength(1);
  expect(
    (
      await request(route, {
        method: "POST",
        cookie: invigilator.cookie,
        body: { kind: "notice", id: alerts[0]!.id },
      })
    ).status,
  ).toBe(200);
  expect((await call(cookie, "Resolve", info)).status).toBe(200);
  expect((await read(cookie)).rooms[0]!.seats[0]!.cases).toHaveLength(1);
  expect(
    (await db.prepare("SELECT kind FROM support_events WHERE ticket='case-a'").all()).results,
  ).toHaveLength(2);
  const resolved = await request("/api/support", {
    method: "POST",
    cookie: admin.cookie,
    body: { action: "resolve", id: "case-b", text: "Resolved separately" },
  });
  expect(resolved.status, await resolved.clone().text()).toBe(200);
  const days = await read(admin.cookie);
  expect(days.rooms.find((x) => x.exam === second.exam)?.seats[0]?.cases).toEqual([]);
  expect(days.rooms.find((x) => x.exam === r.exam)?.seats[0]?.cases).toHaveLength(1);
  await db.exec("UPDATE institution_grants SET revoked='now' WHERE id='delegate'");
  expect((await call(cookie)).status).toBe(403);
});
it("requires custody and handoff, keeps late confirmation separate from grading, and reproduces the old edition", async () => {
  const first = await lead(),
    next = await lead(),
    student = await identity(),
    cookie = first.cookie,
    learner = student.learner.id;
  const r = await room(0, [learner]);
  await starts(r.exam, r.version, [learner]);
  const attempt = r.exam + learner;
  await db
    .prepare("INSERT INTO continuation_devices VALUES(?,'revision','device',?,'2099-01-01','{}')")
    .bind(attempt, at)
    .run();
  expect((await read(cookie)).rooms[0]!.seats[0]?.contact).toBe("Offline");
  await db
    .prepare(
      "INSERT INTO continuation_review(assignment,learner,action,reason,actor,at) VALUES(?,?,'Local finish reported','SENSITIVE','lead',?)",
    )
    .bind(r.exam, learner, at)
    .run();
  const duty = { ...r, learner, owner: next.learner.id, task: "Verify server receipt" };
  expect((await call(cookie, "Assign", duty)).status).toBe(400);
  expect((await call(cookie, "Closeout")).status).toBe(409);
  expect((await call(cookie, "Assign", { ...duty, holder: first.learner.id })).status).toBe(200);
  await call(cookie, "Handoff");
  const edition = (await read(cookie)).editions[0]!.id;
  expect((await call(cookie, "Accept", { edition })).status).toBe(409);
  expect((await call(next.cookie, "Accept", { edition })).status).toBe(200);
  await call(cookie, "Closeout");
  const prior = (await read(cookie)).editions[0]!.id;
  const report = async () => (await call(cookie, "Report", { edition: prior })).text();
  const text = await report();
  expect(text).not.toContain("SENSITIVE");
  expect(text).not.toContain(student.learner.displayName);
  expect(JSON.parse(text).totals.finishes).toBe(1);
  await db
    .prepare(
      "INSERT INTO attempt_evidence_events(id,attempt_id,assessment_version_id,event_type,evidence_kind,server_timestamp,outcome,receipt_id,created_at) VALUES('event',?,?,'submit.requested','submit',?,'accepted','receipt',?)",
    )
    .bind(attempt, r.version, new Date().toISOString(), at)
    .run();
  expect((await read(cookie)).rooms[0]!.seats[0]).toMatchObject({
    state: "Accepted",
    graded: false,
    returned: false,
    finish: false,
  });
  await call(cookie, "Closeout");
  expect((await read(cookie)).editions).toHaveLength(3);
  expect(await report()).toEqual(text);
});

it("keeps a permitted late start, planned break, lost contact, transfer and makeup distinct from an absence", async () => {
  const admin = await lead(),
    cookie = admin.cookie;
  const ids = await Promise.all(
    Array.from({ length: 5 }, async () => (await identity()).learner.id),
  );
  const [late, absent, working, deferred, voided] = ids as [string, string, string, string, string];
  const r = await room(2, ids);
  await starts(r.exam, r.version, [working, voided]);
  const replacement = await room(3, [absent]);
  await db
    .prepare("UPDATE exam_schedules SET original_id=? WHERE assignment_id=?")
    .bind(r.exam, replacement.exam)
    .run();
  await db
    .prepare("UPDATE exam_schedules SET published=json_set(published,?,?) WHERE assignment_id=?")
    .bind("$.seats." + late + ".lastStart", "2099-03-15T16:00:00Z", r.exam)
    .run();
  for (const [id, mark] of [
    [late, "Late"],
    [absent, "Absent"],
  ])
    await db
      .prepare("INSERT INTO exam_attendance VALUES(?,?,?,?,?)")
      .bind(r.exam, id, mark, admin.learner.id, at)
      .run();
  const getRoom = async () => (await read(cookie)).rooms.find((x) => x.exam === r.exam)!;
  const seat = async (id: string) => (await getRoom()).seats.find((s) => s.learner === id)!;
  expect(await seat(late)).toMatchObject({ mark: "Late", state: "Expected", flags: [] });
  expect(await seat(absent)).toMatchObject({ state: "Absent", makeup: replacement.exam });
  expect((await call(cookie, "Deferred", { ...r, learner: deferred })).status).toBe(400);
  for (const [learner, kind] of [
    [deferred, "Deferred"],
    [voided, "Voided"],
  ] as const)
    expect(
      (await call(cookie, kind, { ...r, learner, reference: "Authorization-45" })).status,
    ).toBe(200);
  expect(dayTotals((await getRoom()).seats)).toMatchObject({
    absent: 1,
    deferred: 1,
    voided: 1,
    unresolved: 2,
    outstanding: 2,
  });
  const actor = admin.learner.id,
    attempt = r.exam + working;
  await db.prepare("INSERT INTO exam_signals VALUES(?,?,0,1)").bind(attempt, at).run();
  for (const [action, contact] of [
    ["Break", "Break"],
    ["Lost", "Lost"],
    ["Check contact", "Stale"],
  ] as const) {
    expect((await call(cookie, action, { ...r, learner: working })).status).toBe(200);
    expect((await seat(working)).contact).toBe(contact);
  }
  const duty = { ...r, owner: actor, task: "Check attendance" };
  expect((await call(cookie, "Cover", duty)).status).toBe(200);
  expect((await seat(late)).owner).toBe(actor);
  expect((await seat(working)).owner).toBeNull();
  await db
    .prepare(
      "INSERT INTO exam_interventions(id,assignment_id,learner_id,attempt_id,actor,at,action,reason,outcome) VALUES('move',?,?,?,?,?,'Transfer','SENSITIVE','Applied')",
    )
    .bind(r.exam, working, attempt, actor, new Date().toISOString())
    .run();
  expect(await seat(working)).toMatchObject({
    transferred: true,
    contact: "Replacement",
    finish: false,
    seen: null,
  });
});
