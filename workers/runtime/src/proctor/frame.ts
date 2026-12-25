import { SignJWT, jwtVerify } from "jose";
import { LaunchRequestError } from "../launch/create-preview-attempt";
import {
  readHarborSessionContext,
  readHarborSessionContextBySessionId,
} from "../routes/auth/session";
import type { AppContext } from "../routes/hono-utils";
import { readJsonObject } from "../routes/route-request-utils";
import { schedule, seatFor } from "../scheduling/store";
import { pinned } from "./provider";

type Auth = { BOOTSTRAP_SIGNING_SECRET: string; HARBOR_DB: D1Database };
const name = "__Host-deliver-proctor";
const audience = "deliver-proctor-frame";
const signingKey = (env: Auth) =>
  new TextEncoder().encode(audience + "." + env.BOOTSTRAP_SIGNING_SECRET);
function blocked(): never {
  throw new LaunchRequestError(
    403,
    "Return to the original browser, allow cookies for the provider frame and reopen check-in.",
  );
}

// The institutional cookie remains SameSite=Lax. This cookie can authorize
// only one published seat, and only for the life of the campus login.
export async function frameCookie(
  env: Auth,
  checkin: string,
  session: { id: string; expiresAt: string },
) {
  const token = await new SignJWT({ checkin })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience(audience)
    .setSubject(session.id)
    .setExpirationTime(Math.floor(Date.parse(session.expiresAt) / 1000))
    .sign(signingKey(env));
  return (
    name +
    "=" +
    token +
    "; Secure; HttpOnly; SameSite=None; Path=/; Expires=" +
    new Date(session.expiresAt).toUTCString()
  );
}
export async function frameIdentity(env: Auth, request: Request, id: string, assignment: string) {
  const campus = await readHarborSessionContext(request, env);
  if (campus) return campus;
  const token = request.headers
    .get("cookie")
    ?.split(";")
    .map((v) => v.trim())
    .find((v) => v.startsWith(name + "="))
    ?.slice(name.length + 1);
  if (!token) blocked();
  let session: string | undefined;
  try {
    const { payload } = await jwtVerify(token, signingKey(env), {
      audience,
      algorithms: ["HS256"],
      requiredClaims: ["exp", "sub"],
    });
    if (payload.checkin === id) session = payload.sub;
  } catch {
    blocked();
  }
  if (!session) blocked();
  const user = await readHarborSessionContextBySessionId(env, session);
  if (
    !user ||
    !(await env.HARBOR_DB.prepare(
      "SELECT 1 FROM proctor_sessions WHERE id=? AND assignment=? AND active=1 AND tenant=? AND learner=?",
    )
      .bind(id, assignment, user.learner.tenantId, user.learner.id)
      .first())
  )
    blocked();
  return user;
}
export async function entry(c: AppContext) {
  const body = await readJsonObject(c.req.raw);
  if (typeof body.checkin !== "string") blocked();
  const row = await c.env.HARBOR_DB.prepare(
    "SELECT assignment,tenant,learner,binding FROM proctor_sessions WHERE id=? AND active=1",
  )
    .bind(body.checkin)
    .first<{ assignment: string; tenant: string; learner: string; binding: string }>();
  if (!row) blocked();
  const { learner } = await frameIdentity(c.env, c.req.raw, body.checkin, row.assignment);
  if (
    learner.id !== row.learner ||
    learner.tenantId !== row.tenant ||
    c.req.header("x-harbor-frame-mode") !== "iframe" ||
    c.req.header("x-harbor-embed-origin") !== pinned(c.env, row.tenant, row.binding).origin
  )
    blocked();
  const { live } = await schedule(c.env.HARBOR_DB, row.assignment);
  if (!live) blocked();
  const seat = seatFor(live, row.learner);
  return Response.json(
    { id: row.assignment, room: seat.name, support: seat.proctor?.support },
    { headers: { "Cache-Control": "no-store" } },
  );
}
