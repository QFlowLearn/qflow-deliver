import type { CampusOverview, Connection } from "@harbor/attempt-protocol";
import { readStaffPrincipal } from "../staff/authorization";
import { readJsonObject } from "../routes/route-request-utils";
import type { AppContext } from "../routes/hono-utils";
import { sha256Hex } from "../publish/digest";
import { reject } from "./catalog";
import { authorProof } from "./campus-access";
import { enrollment, readRoster } from "./campus-roster";
import { grades, returnGrades } from "./campus-grades";

export async function overview(db: D1Database, tenant: string): Promise<CampusOverview> {
  const rows = async <K extends keyof CampusOverview>(sql: string) =>
    (await db.prepare(sql).bind(tenant).all<CampusOverview[K][number]>()).results;
  return {
    platforms: await rows<"platforms">(
      "SELECT id,issuer,deployment_id deployment,updated_at updated FROM lti_registrations WHERE tenant_id=?",
    ),
    sources: await rows<"sources">(
      "SELECT source_name name,status,updated_at updated FROM provisioning_sources WHERE tenant_id=?",
    ),
    launches: await rows<"launches">(
      `SELECT registration,context,subject,name,kind,at,roster,grades FROM campus_launches l JOIN lti_registrations r ON r.id=l.registration WHERE r.tenant_id=? ORDER BY at DESC`,
    ),
    connections: await rows<"connections">(
      `SELECT c.*,a.title,
 (SELECT MAX(p.linked_at) FROM lti_deep_link_placements p WHERE p.registration_id=c.registration AND p.context_id=c.context AND p.assignment_id=c.exam AND p.section_id=c.section) placement,
 (SELECT MAX(l.updated_at) FROM lti_attempt_launches l JOIN attempt_entries e ON e.id=l.attempt_id WHERE e.assignment_id=c.exam AND l.registration_id=c.registration AND l.context_id=c.context AND e.assessment_version_id=c.version) student
 FROM campus_courses c JOIN assignments a ON a.id=c.exam JOIN assessments t ON t.id=a.assessment_id WHERE t.tenant_id=? ORDER BY a.title`,
    ),
    publications: await rows<"publications">(
      `SELECT a.id exam,p.qflow_tenant_id workspace,p.id publication,p.assessment_version_id version FROM qflow_publish_requests p JOIN assignments a ON a.assessment_version_id=p.assessment_version_id AND a.assessment_id=p.assessment_id WHERE p.tenant_id=? AND p.status='published' ORDER BY p.created_at DESC`,
    ),
    history: await rows<"history">(
      "SELECT exam,actor,operation,at,summary FROM campus_history WHERE tenant=? ORDER BY id DESC LIMIT 50",
    ),
    verified: await rows<"verified">(
      `SELECT c.exam,MAX(h.accepted) at FROM campus_courses c JOIN attempt_entries a ON a.assignment_id=c.exam JOIN campus_returns h ON h.attempt=a.id JOIN lti_registrations r ON r.id=c.registration WHERE r.tenant_id=? GROUP BY c.exam`,
    ),
  };
}

export async function campus(ctx: AppContext) {
  ctx.header("Cache-Control", "private, no-store");
  const env = ctx.env,
    db = env.HARBOR_DB;
  const { tenantId: tenant, learnerId: actor, grants } = await readStaffPrincipal(ctx.req.raw, env);
  if (!grants.some((g) => g.role === "tenant-administrator" && g.assignmentId === null))
    reject("Institution administrator required.", 403);
  const b = await readJsonObject(ctx.req.raw);
  const field = (key: string) => (typeof b[key] === "string" ? b[key].trim() : "");
  const operation = field("operation"),
    exam = field("exam");
  if (operation === "overview") return ctx.json(await overview(db, tenant));
  const a = await db
    .prepare(
      "SELECT a.title,a.assessment_version_id version,a.status FROM assignments a JOIN assessments t ON t.id=a.assessment_id WHERE a.id=? AND t.tenant_id=?",
    )
    .bind(exam, tenant)
    .first<{ title: string; version: string; status: string }>();
  if (!a) reject("Unknown assessment.", 404);
  const c = await db
    .prepare("SELECT * FROM campus_courses WHERE exam=?")
    .bind(exam)
    .first<Connection>();
  const at = new Date().toISOString();
  const review = async (
    changes: string[],
    issues: string[],
    details: unknown,
    writes: D1PreparedStatement[],
    send?: () => Promise<void>,
  ) => {
    const { token: provided, ...input } = b;
    const token = await sha256Hex(
      new TextEncoder().encode(JSON.stringify([tenant, actor, input, details, changes, issues])),
    );
    if (provided === undefined) return ctx.json({ changes, issues, token });
    if (provided !== token || issues.length)
      reject("Review the current changes before applying.", 409);
    const history = db
      .prepare(
        "INSERT INTO campus_history(tenant,actor,exam,operation,summary,at,details) VALUES(?,?,?,?,?,?,?)",
      )
      .bind(tenant, actor, exam, operation, changes[0] ?? operation, at, JSON.stringify(details));
    await db.batch([...writes, history]);
    if (send) await send();
    return ctx.json({ saved: true });
  };
  if (operation === "connect") {
    const { registration, context, subject, expires } = Object.fromEntries(
      ["registration", "context", "subject", "expires"].map((k) => [k, field(k)]),
    );
    const maximum = Number(b.maximum);
    if (
      !registration ||
      !subject ||
      !context ||
      !expires ||
      !(Date.parse(expires) > Date.now()) ||
      !Number.isFinite(maximum) ||
      maximum <= 0 ||
      a.status !== "active"
    )
      reject("Select an active exam, instructor, future end date and positive grade maximum.");
    const source = await db
      .prepare(
        `SELECT l.name,r.issuer FROM campus_launches l JOIN lti_registrations r ON r.id=l.registration WHERE r.tenant_id=? AND registration=? AND context=? AND subject=? AND kind!='Student' AND at>? LIMIT 1`,
      )
      .bind(tenant, registration, context, subject, new Date(Date.now() - 86400000).toISOString())
      .first<{ name: string; issuer: string }>();
    if (!source) reject("Reopen this course with an instructor account.", 403);
    if (
      c &&
      (c.registration !== registration ||
        c.context !== context ||
        c.version !== a.version ||
        c.maximum !== maximum)
    )
      reject("Use a new assignment for a new course, version or grade column.");
    const pub = await db
      .prepare(
        "SELECT qflow_tenant_id workspace,id publication FROM qflow_publish_requests WHERE tenant_id=? AND assessment_version_id=? AND status='published' ORDER BY created_at DESC LIMIT 1",
      )
      .bind(tenant, a.version)
      .first<{ workspace: string; publication: string }>();
    const workspace = pub?.workspace ?? null,
      publication = pub?.publication ?? null,
      member = field("member") || null;
    const receipt = await authorProof(env, { workspace, publication, member, version: a.version });
    const section = c?.section ?? "campus_" + crypto.randomUUID();
    const end = new Date(expires).toISOString();
    const changes = [
      a.title + " · " + maximum + " points",
      source.name + " · " + source.issuer + " · " + subject,
      "Course " + context + " · through " + end,
    ];
    if (c)
      changes.push("Replace teaching access for " + c.subject + " · existing records retained");
    if (receipt) changes.push("Author " + workspace + " · " + member + " · receipt " + receipt);
    const writes = [];
    if (!c)
      writes.push(
        db
          .prepare("INSERT INTO sections VALUES(?,?,'lti',?,?,?,?)")
          .bind(section, tenant, section, a.title + " · " + context, at, at),
        db
          .prepare("INSERT INTO assignment_section_targets VALUES(?,?,?,?)")
          .bind(crypto.randomUUID(), exam, section, at),
      );
    writes.push(
      db
        .prepare(`INSERT INTO campus_courses (exam,version,registration,context,section,subject,expires,maximum,owner,workspace,publication,member,receipt,verified)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(exam) DO UPDATE SET subject=excluded.subject,expires=excluded.expires,owner=excluded.owner,member=excluded.member,verified=excluded.verified,receipt=excluded.receipt,workspace=excluded.workspace,publication=excluded.publication,revoked=NULL,instructor_at=CASE WHEN subject=excluded.subject THEN instructor_at ELSE NULL END`)
        .bind(
          exam,
          a.version,
          registration,
          context,
          section,
          subject,
          end,
          maximum,
          actor,
          workspace,
          publication,
          member,
          receipt,
          at,
        ),
    );
    return review(
      changes,
      [],
      {
        version: a.version,
        publication,
        member,
        receipt,
        registration,
        context,
        subject,
        end,
        previous: c?.subject,
      },
      writes,
    );
  }
  if (!c) reject("Connect the exam first.");
  if (operation === "grades") return ctx.json(await grades(db, tenant, c));
  if (operation === "revoke")
    return review(
      [
        "End teaching access · " + c.subject,
        "Preserve enrollment, submissions and publication receipts.",
      ],
      [],
      { member: c.member, subject: c.subject },
      [db.prepare("UPDATE campus_courses SET revoked=? WHERE exam=?").bind(at, exam)],
    );
  if (operation === "rollover") {
    const next = field("next");
    if (
      !next ||
      next === c.context ||
      (await db
        .prepare("SELECT 1 FROM campus_courses WHERE registration=? AND context=?")
        .bind(c.registration, next)
        .first())
    )
      reject("Enter a different next-term course identifier.");
    return ctx.json({
      changes: [
        c.context + " → " + next,
        "New assignment and empty gradebook required",
        "Retire prior links · " + c.registration + " · " + c.exam,
        "Reconfirm teaching access, publication and roster after rollover.",
      ],
    });
  }
  if (c.version !== a.version) reject("Review the changed assessment edition.", 409);
  if (operation === "roster" || operation === "verify") {
    if (c.revoked || c.expires <= at)
      reject("Renew teaching access before reading the roster.", 403);
    if ((await authorProof(env, c)) !== c.receipt) reject("Review the Author receipt.", 403);
    const { issuer, members } = await readRoster(env, c);
    const links: Record<string, string> = {};
    if (b.links !== undefined) {
      if (!b.links || typeof b.links !== "object" || Array.isArray(b.links))
        reject("Review the proposed identities.");
      for (const [key, value] of Object.entries(b.links)) {
        if (!key || typeof value !== "string" || !value || key === "__proto__")
          reject("Select a valid person.");
        links[key] = value;
      }
    }
    const plan = await enrollment(db, tenant, c, issuer, members, at, links);
    if (plan.reviewSubjects.length)
      return ctx.json({
        changes: plan.changes,
        issues: plan.issues,
        subjects: plan.reviewSubjects,
      });
    if (operation === "verify") {
      await db.prepare("UPDATE campus_courses SET verified=? WHERE exam=?").bind(at, exam).run();
      return ctx.json({
        changes: ["Teaching access and roster verified", plan.changes[0]],
        issues: plan.issues,
      });
    }
    return review(plan.changes, plan.issues, plan.entries, plan.writes);
  }
  const rows = await grades(db, tenant, c);
  const ids = b.learners;
  if (!Array.isArray(ids) || !ids.length || ids.length > 25) reject("Select one to 25 students.");
  const selection = rows.filter((r) => ids.includes(r.learner));
  if (selection.length !== ids.length) reject("Review the selected students.", 403);
  if (operation === "send") {
    if (selection.some((r) => !r.eligible))
      reject("Select ready scores, corrections or rejected grades.");
    return review(
      [
        "Return " + selection.length + " grades",
        ...selection.map(
          (r) =>
            r.name +
            " · " +
            (r.accepted ? r.previous + " / " + r.previousMax + " → " : "") +
            r.score +
            " / " +
            r.maximum +
            " · " +
            r.column,
        ),
      ],
      [],
      selection,
      [],
      () => returnGrades(env, selection),
    );
  }
  if (operation !== "decision") reject("Unknown integration action.");
  const decision = field("decision"),
    reason = field("reason");
  if (
    !["Held", "Excused", "Clear"].includes(decision) ||
    !reason ||
    reason.length > 300 ||
    (decision === "Excused" && selection.some((r) => r.attempt))
  )
    reject("Give a reason. Only students without attempts may be excused.");
  return review(
    [
      decision + " · " + selection.length + " students",
      ...selection.map((r) => r.name + " · " + r.stage),
    ],
    [],
    { ids, decision, reason },
    selection.map((r) =>
      db
        .prepare(
          "INSERT INTO campus_dispositions VALUES(?,?,?) ON CONFLICT(exam,learner) DO UPDATE SET decision=excluded.decision",
        )
        .bind(exam, r.learner, decision),
    ),
  );
}
