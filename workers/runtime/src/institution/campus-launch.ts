import { resolveLtiServiceCapabilities, type LTISession } from "@longsightgroup/lti-tool";
import { teaching } from "./campus-access";
import { reject } from "./catalog";
import type { VerifiedLtiLaunch } from "../lti/launch-context";
import type { LtiEnv } from "../lti/types";
import {
  buildSessionCookieHeader,
  createHarborSession,
  ensureLearnerIdentity,
} from "../routes/auth/session";

export async function observe(
  env: LtiEnv,
  launch: VerifiedLtiLaunch,
  kind: "Instructor" | "Picker",
) {
  const { ltiSession: s, registration: r } = launch;
  if (!s.user.id || !s.context.id) return;
  const caps = resolveLtiServiceCapabilities(s);
  await env.HARBOR_DB.prepare(`INSERT INTO campus_launches(registration,context,subject,name,kind,session,at,roster,grades)
 VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(registration,context,subject,kind) DO UPDATE SET name=excluded.name,session=excluded.session,at=excluded.at,roster=excluded.roster,grades=excluded.grades`)
    .bind(
      r.id,
      s.context.id,
      s.user.id,
      s.user.name || s.user.id,
      kind,
      s.id,
      new Date().toISOString(),
      Number(!!caps.nrps.membershipUrl),
      Number(!!caps.ags.lineitem),
    )
    .run();
}
function page(content: string) {
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>QFlow · Assessments</title><style>body{font:1rem/1.5 system-ui;color:#182b41;margin:3rem auto;padding:0 1rem;max-width:38rem}h1{font-size:1.5rem}button{font:inherit;display:block;background:white;color:#145292;border:1px solid #ccd6e0;border-radius:.5rem;padding:1rem;margin:.5rem 0;width:100%;text-align:left;cursor:pointer}button:hover{background:#eff6ff}</style><main><h1>QFlow assessments</h1>${content}</main></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
      },
    },
  );
}
function escape(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
}
export async function choices(env: LtiEnv, registration: string, s: LTISession) {
  if (!s.context.id || !s.user.id || (!s.isInstructor && !s.isAdmin))
    reject("Launch from an instructor course.", 403);
  return teaching(env, registration, s.context.id, s.user.id);
}
export async function instructorLaunch(
  env: LtiEnv,
  launch: VerifiedLtiLaunch,
  picker: boolean,
  assignment?: string,
) {
  const { ltiSession: s, registration: r } = launch;
  await observe(env, launch, picker ? "Picker" : "Instructor");
  const courses = await choices(env, r.id, s);
  if (!courses.length)
    return page(
      "<p>Ask your QFlow administrator to connect this course under Institution → Integrations, then reopen the tool.</p>",
    );
  if (picker)
    return page(
      `<form method="post" action="/api/lti/deep-linking/response"><input type="hidden" name="session" value="${escape(s.id)}">${courses.map((c) => `<button name="exam" value="${escape(c.exam)}">${escape(c.title)} · ${c.maximum} points</button>`).join("")}</form>`,
    );
  if (assignment && !courses.some((c) => c.exam === assignment))
    reject("This exam is outside your course.", 403);
  if (!s.user.id) reject("Missing course identity.", 403);
  const db = env.HARBOR_DB;
  const identity = { db, providerKind: "lti" as const, issuer: r.issuer, subject: s.user.id };
  const learner = await ensureLearnerIdentity({
    ...identity,
    tenantId: r.tenant_id,
    displayName: s.user.name || s.user.id,
  });
  const session = await createHarborSession({ ...identity, learner });
  await db
    .prepare("INSERT INTO campus_staff_sessions VALUES(?,?,?,?)")
    .bind(session.id, r.id, s.context.id, s.user.id)
    .run();
  if (assignment)
    await db
      .prepare("UPDATE campus_courses SET instructor_at=? WHERE exam=?")
      .bind(new Date().toISOString(), assignment)
      .run();
  return new Response(null, {
    status: 303,
    headers: {
      location: assignment ? "/roster?exam=" + encodeURIComponent(assignment) : "/roster",
      "set-cookie": await buildSessionCookieHeader(
        session.id,
        env.BOOTSTRAP_SIGNING_SECRET,
        session.expiresAt,
      ),
    },
  });
}
