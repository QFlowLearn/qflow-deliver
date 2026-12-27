import { applyD1Migrations } from "cloudflare:test";
import { submitLtiLaunch } from "./lti-test-launch";
import { get, postForm } from "./lti-test-environment";
import {
  extractAuthorizeParams,
  issueSignedDeepLinkingIdToken,
  servePlatformJwks,
} from "./lti-test-platform";
import { env } from "cloudflare:test";
import { beforeEach, it, expect } from "vitest";
import type { CampusOverview, CampusReview } from "@harbor/attempt-protocol";
import { assignment, identity, request, grant } from "./assigned-fixture";
import { createRegistration } from "./lti-test-fixtures";
import { enrollment, rosterPeople } from "../src/institution/campus-roster";
import { teaching, authorProof } from "../src/institution/campus-access";
import { grades } from "../src/institution/campus-grades";

const db = env.HARBOR_DB,
  tenant = "tenant_auth",
  issuer = "https://platform.harbor.test",
  now = new Date().toISOString();
const route = "/api/institution/integrations";
const submit = (cookie: string, body: unknown) => request(route, { cookie, body, method: "POST" });
beforeEach(async () => {
  await applyD1Migrations(db, env.TEST_MIGRATIONS);
  await db.exec("DELETE FROM campus_courses; DELETE FROM campus_launches;");
});
async function setup() {
  const { assignmentId: exam } = await assignment();
  const admin = await identity();
  await grant(admin.learner.id, "tenant-administrator");
  const { registrationId: registration } = await createRegistration({ tenantId: tenant });
  const body = {
    operation: "connect",
    exam,
    registration,
    context: "BIO",
    subject: "faculty",
    maximum: 100,
    expires: "2098-01-01T00:00:00Z",
  };
  await db
    .prepare("INSERT INTO campus_launches VALUES(?,?,?,?,?,?,?,?,?)")
    .bind(registration, "BIO", "faculty", "Faculty", "Picker", "session", now, 0, 0)
    .run();
  const preview = await submit(admin.cookie, body);
  expect(preview.status, await preview.clone().text()).toBe(200);
  const { token } = await preview.json<CampusReview>();
  expect((await submit(admin.cookie, { ...body, token, maximum: 50 })).status).toBe(409);
  expect(await db.prepare("SELECT * FROM campus_courses").first()).toBeNull();
  expect((await submit(admin.cookie, { ...body, token })).status).toBe(200);
  const { connections } = await (
    await submit(admin.cookie, { operation: "overview" })
  ).json<CampusOverview>();
  const course = connections.find((c) => c.exam === exam);
  if (!course) throw Error("No course");
  return { course, admin, exam, body };
}
const member = (id: number) => ({
  userId: "person-" + id,
  status: "Active",
  roles: ["http://purl.imsglobal.org/vocab/lis/v2/membership#Learner"],
  name: "Sam Lee",
  email: "person" + id + "@example.test",
});
it("resolves 187 cross-listed seats by subject, preserves overrides and never grants a teaching role in another course", async () => {
  const { course, exam, admin } = await setup();
  const people = Array.from({ length: 180 }, (_, i) => member(i));
  const plan = await enrollment(
    db,
    tenant,
    course,
    issuer,
    [...people, ...people.slice(0, 7)],
    now,
  );
  expect(plan.issues).toEqual([]);
  expect(plan.entries).toHaveLength(180);
  expect(await grades(db, tenant, course)).toEqual([]);
  await db.batch(plan.writes);
  const before = await grades(db, tenant, course);
  expect(before).toHaveLength(180);
  const next = [...people.slice(2), member(180), member(181), member(182)];
  const subject = "person-2";
  const lookup = async () =>
    db
      .prepare("SELECT learner_id FROM learner_identities WHERE issuer=? AND subject=?")
      .bind(issuer, subject)
      .first<string>("learner_id");
  const original = await lookup();
  const change = await enrollment(
    db,
    tenant,
    course,
    issuer,
    [
      { ...member(2), email: "changed@example.test" },
      ...next.slice(1),
      { ...member(183), roles: ["http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor"] },
    ],
    now,
  );
  expect(change.issues).toEqual([]);
  expect(change.changes.filter((x) => x.startsWith("Withdraw"))).toHaveLength(2);
  await db.batch(change.writes);
  expect(await lookup()).toBe(original);
  const late = await db
    .prepare("SELECT learner_id FROM learner_identities WHERE subject='person-182'")
    .first<string>("learner_id");
  await db
    .prepare(
      `INSERT INTO assignment_learner_overrides(id,assignment_id,learner_id,policy_overrides_json,created_by_role,created_by_id,updated_by_role,updated_by_id,created_at,updated_at) VALUES('extra',?,?,'{"additionalTimeSeconds":600}','instructor','a','instructor','a',?,?)`,
    )
    .bind(exam, late, now, now)
    .run();
  const repeat = await enrollment(
    db,
    tenant,
    course,
    issuer,
    change.entries.map((p) => ({ ...member(0), userId: p.subject, email: p.email ?? undefined })),
    now,
  );
  await db.batch(repeat.writes);
  const after = await grades(db, tenant, course);
  expect(after.filter((g) => g.enrolled)).toHaveLength(181);
  expect(after.filter((g) => !g.enrolled)).toHaveLength(2);
  expect(after.find((g) => g.learner === late)).toMatchObject({
    extra: 600,
    stage: "Expected",
    score: null,
    eligible: false,
  });
  const absent = after.find((g) => g.learner === late);
  const decision = {
    operation: "decision",
    exam,
    decision: "Excused",
    learners: [absent?.learner],
    reason: "Approved absence",
  };
  const preview = await (await submit(admin.cookie, decision)).json<CampusReview>();
  expect((await submit(admin.cookie, { ...decision, token: preview.token })).status).toBe(200);
  expect((await grades(db, tenant, course)).find((g) => g.learner === late)).toMatchObject({
    stage: "Excused",
    score: null,
  });
  expect((await submit(admin.cookie, { operation: "send", exam, learners: [late] })).status).toBe(
    400,
  );
  expect(await teaching(env, course.registration, "BIO", "person-183")).toEqual([]);
  expect(
    rosterPeople([member(1), { ...member(1), email: "collision@example.org" }]).conflicts,
  ).toEqual(["person-1"]);
});
it("requires a live tenant grant, exact launch and fresh roster authorization; a revoked mapping retains historical evidence", async () => {
  const { course, admin, body, exam } = await setup();
  const other = await identity("other");
  await grant(other.learner.id, "tenant-administrator", null, "other");
  const outsider = await (
    await submit(other.cookie, { operation: "overview" })
  ).json<CampusOverview>();
  expect(outsider.connections).toEqual([]);
  expect(outsider.launches).toEqual([]);
  expect((await submit(other.cookie, { operation: "grades", exam })).status).toBe(404);
  expect((await submit(other.cookie, body)).status).toBe(404);
  const faculty = await identity();
  await grant(faculty.learner.id, "assessment-manager");
  expect((await submit(faculty.cookie, { operation: "overview" })).status).toBe(403);
  expect((await submit(admin.cookie, { ...body, context: "Other" })).status).toBe(403);
  expect((await submit(admin.cookie, { operation: "roster", exam })).status).toBe(409);
  const methods = () => teaching(env, course.registration, course.context, course.subject);
  expect(await methods()).toHaveLength(1);
  expect(await teaching(env, course.registration, "Other", course.subject)).toEqual([]);
  const op = { operation: "revoke", exam };
  const { token } = await (await submit(admin.cookie, op)).json<CampusReview>();
  expect((await submit(admin.cookie, { ...op, token })).status).toBe(200);
  expect(await methods()).toEqual([]);
  expect(
    await db.prepare("SELECT version FROM campus_courses WHERE exam=?").bind(exam).first(),
  ).toMatchObject({ version: course.version });
  await expect(
    authorProof(
      { HARBOR_DB: db },
      { ...course, workspace: "workspace", member: "teacher", publication: "edition" },
    ),
  ).rejects.toThrow("Configure Author");
});

it("uses a signed course launch for the picker and scoped instructor session, then blocks a withdrawn learner without reactivating them", async () => {
  servePlatformJwks();
  const { course, exam } = await setup();
  const platform = { issuer, clientId: "harbor-client", deploymentId: "deployment-1" };
  const instructor = {
    ...platform,
    subject: "faculty",
    contextId: course.context,
    resourceLinkId: "resource-1",
    roles: ["http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor"],
  };
  const picker = async () => {
    const query = new URLSearchParams({
      iss: issuer,
      client_id: platform.clientId,
      lti_deployment_id: platform.deploymentId,
      login_hint: "faculty",
      target_link_uri: "https://harbor.local/api/lti/launch",
    });
    const login = await get("/api/lti/login?" + query);
    const { nonce, state } = extractAuthorizeParams(login.headers.get("location"));
    const token = await issueSignedDeepLinkingIdToken({
      issuer,
      audience: platform.clientId,
      subject: "faculty",
      nonce,
      deploymentId: platform.deploymentId,
      targetLinkUri: "https://harbor.local/api/lti/launch",
      returnUrl: "https://platform.harbor.test/return",
      roles: instructor.roles,
    });
    return postForm("/api/lti/launch", { state, id_token: token });
  };
  expect(await (await picker()).text()).not.toContain(exam);
  await db
    .prepare("UPDATE campus_courses SET context='context-deep-linking' WHERE exam=?")
    .bind(exam)
    .run();
  const html = await (await picker()).text();
  expect(html).toContain(exam);
  const session = html.match(/name="session" value="([^"]+)"/)?.[1];
  if (!session) throw Error("Missing selection form");
  const path = "/api/lti/deep-linking/response";
  expect((await postForm(path, { exam: "elsewhere", session })).status).toBe(403);
  const placement = await postForm(path, { exam, session });
  expect(placement.status, await placement.clone().text()).toBe(200);
  const key = await db
    .prepare("SELECT placement_key FROM lti_deep_link_placements WHERE assignment_id=?")
    .bind(exam)
    .first<string>("placement_key");
  if (!key) throw Error("Missing placement");
  const launch = {
    ...instructor,
    custom: { harbor_deep_link_placement_key: key },
    contextId: "context-deep-linking",
  };
  const teachingLaunch = await submitLtiLaunch(launch);
  expect(teachingLaunch.status, await teachingLaunch.clone().text()).toBe(303);
  expect(teachingLaunch.headers.get("location")).toBe("/roster?exam=" + exam);
  const cookie = teachingLaunch.headers.get("set-cookie")?.split(";")[0];
  const roster = () => request("/api/instructor/assignments/" + exam + "/roster", { cookie });
  expect((await roster()).status).toBe(200);
  const other = await assignment();
  expect(
    (await request("/api/instructor/assignments/" + other.assignmentId + "/roster", { cookie }))
      .status,
  ).toBe(403);
  expect(
    await db.prepare("SELECT 1 FROM attempt_entries WHERE assignment_id=?").bind(exam).first(),
  ).toBeNull();
  await db.prepare("UPDATE campus_courses SET revoked=? WHERE exam=?").bind(now, exam).run();
  expect((await roster()).status).toBe(403);
  const student = {
    ...launch,
    roles: ["http://purl.imsglobal.org/vocab/lis/v2/membership#Learner"],
    subject: "new-learner",
  };
  expect((await submitLtiLaunch(student)).status).toBe(403);
  const add = await enrollment(
    db,
    tenant,
    course,
    issuer,
    [{ ...member(402), userId: student.subject }],
    now,
  );
  await db.batch(add.writes);
  const started = await submitLtiLaunch(student);
  expect(started.status, await started.clone().text()).toBe(302);
  const remove = await enrollment(db, tenant, course, issuer, [member(403)], now);
  expect(remove.changes.join(" ")).toContain("retain attempt");
  await db.batch(remove.writes);
  expect((await submitLtiLaunch(student)).status).toBe(403);
  expect((await grades(db, tenant, course)).filter((r) => r.attempt)).toMatchObject([
    { stage: "Held", enrolled: 0 },
  ]);
});

it("requires review for shared contact information and can keep two people separate in one approval", async () => {
  const { course } = await setup();
  const primary = await identity(tenant);
  const first = member(901),
    second = member(902);
  const shared = "office@example.test";
  const members = [
    { ...first, email: shared },
    { ...second, email: shared },
  ];
  await db
    .prepare("UPDATE harbor_learners SET email=? WHERE id=?")
    .bind(shared, primary.learner.id)
    .run();
  const preview = await enrollment(db, tenant, course, issuer, members, now);
  expect(preview.reviewSubjects.map((p) => p.subject)).toEqual([first.userId, second.userId]);
  expect(preview.issues).toHaveLength(2);
  const conflicting = await enrollment(db, tenant, course, issuer, members, now, {
    [first.userId]: primary.learner.id,
    [second.userId]: primary.learner.id,
  });
  expect(conflicting.issues.join(" ")).toContain("More than one subject");
  const outsider = await identity("other");
  const wrong = await enrollment(db, tenant, course, issuer, members, now, {
    [first.userId]: outsider.learner.id,
  });
  expect(wrong.issues.join(" ")).toContain("Review the existing link");
  const resolved = await enrollment(db, tenant, course, issuer, members, now, {
    [first.userId]: primary.learner.id,
    [second.userId]: "distinct",
  });
  expect(resolved.issues).toEqual([]);
  await db.batch(resolved.writes);
  const students = await grades(db, tenant, course);
  expect(students).toHaveLength(2);
  expect(students.map((s) => s.learner)).toContain(primary.learner.id);
  expect((await enrollment(db, tenant, course, issuer, members, now)).issues).toEqual([]);
  expect((await enrollment(db, tenant, course, issuer, [], now)).issues.join(" ")).toContain(
    "Empty course",
  );
});
