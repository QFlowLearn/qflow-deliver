import { frameCookie, frameIdentity } from "./frame";
import { LaunchRequestError } from "../launch/create-preview-attempt";
import { requireHarborSessionContext } from "../routes/auth/session";
import type { AppContext } from "../routes/hono-utils";
import { readAssignmentIdParam } from "../routes/route-params";
import { readJsonObject } from "../routes/route-request-utils";
import { allowedAt, schedule, seatFor } from "../scheduling/store";
import { authenticate, form, pinned, provider, type ConnectionEnv, type State } from "./provider";

export interface Session {
  id: string;
  tenant: string;
  assignment: string;
  learner: string;
  room: string;
  binding: string;
  attempt: string | null;
  state: State;
  checked: string;
  incident: string | null;
  disposition: string | null;
  conclusion: string | null;
  warnings: number;
}
type Store = ConnectionEnv & { HARBOR_DB: D1Database };
function denied(): never {
  throw new LaunchRequestError(403, "Use your assigned proctor check-in.");
}
async function current(db: D1Database, assignment: string, learner: string, tenant: string) {
  return db
    .prepare(
      "SELECT * FROM proctor_sessions WHERE assignment=? AND learner=? AND tenant=? AND active=1",
    )
    .bind(assignment, learner, tenant)
    .first<Session>();
}
export async function refresh(env: Store, row: Session, finish = false) {
  let state: State = "Provider unavailable";
  try {
    const c = pinned(env, row.tenant, row.binding);
    state = await provider(c, row.id, finish);
    if (!finish && !row.attempt && (state === "Finished" || row.conclusion === "rejected"))
      state = "Declined";
  } catch {
    /* Missing or changed credentials cannot admit a candidate. */
  }
  await env.HARBOR_DB.prepare("UPDATE proctor_sessions SET state=?,checked=? WHERE id=?")
    .bind(state, new Date().toISOString(), row.id)
    .run();
  return state;
}
export async function checkIn(c: AppContext) {
  const { learner, session } = await requireHarborSessionContext(c.req.raw, c.env);
  const db = c.env.HARBOR_DB,
    id = readAssignmentIdParam(c),
    body = await readJsonObject(c.req.raw);
  const { live } = await schedule(db, id);
  if (!live) denied();
  const seat = seatFor(live, learner.id);
  if (!seat.proctor || !seat.seconds) denied();
  const config = pinned(c.env, learner.tenantId, seat.proctor.binding);
  const active = await db
    .prepare("SELECT 1 FROM assignments WHERE id=? AND status='active' AND assessment_version_id=?")
    .bind(id, live.version)
    .first();
  if (!active) denied();
  let row = await current(db, id, learner.id, learner.tenantId);
  if (!row?.attempt && !allowedAt(seat, Date.now())) denied();
  if (!row) {
    if (body.action !== "start") denied();
    row = await db
      .prepare(
        "INSERT INTO proctor_sessions(id,tenant,assignment,learner,room,binding,state,checked) VALUES(?,?,?,?,?,?,'Pending review',?) RETURNING *",
      )
      .bind(
        crypto.randomUUID(),
        learner.tenantId,
        id,
        learner.id,
        seat.name,
        seat.proctor.binding,
        new Date().toISOString(),
      )
      .first<Session>();
  }
  if (!row || row.binding !== seat.proctor.binding || row.room !== seat.name) denied();
  const state = await refresh(c.env, row);
  const end =
    seat.close ?? new Date(Date.parse(seat.lastStart) + seat.seconds * 1000).toISOString();
  const start = body.action === "start" && (state === "Pending review" || state === "Admitted");
  return Response.json(
    {
      state,
      ...(start
        ? { form: await form(config, row.id, { opens: seat.opens, end, seconds: seat.seconds }) }
        : {}),
    },
    {
      headers: {
        "cache-control": "no-store",
        ...(start ? { "Set-Cookie": await frameCookie(c.env, row.id, session) } : {}),
      },
    },
  );
}

export async function admit(
  env: Store,
  live: import("../scheduling/store").Publication | null,
  assignment: string,
  learner: string,
  tenant: string,
  request: Request | undefined,
  session: unknown,
  attempt?: string,
) {
  if (!live) return;
  const seat = seatFor(live, learner);
  if (!seat.proctor) return;
  const row = await current(env.HARBOR_DB, assignment, learner, tenant);
  if (
    !row ||
    row.id !== session ||
    row.room !== seat.name ||
    row.binding !== seat.proctor.binding ||
    row.attempt !== (attempt ?? null)
  )
    denied();
  const config = pinned(env, tenant, row.binding);
  if (
    request?.headers.get("x-harbor-frame-mode") !== "iframe" ||
    request.headers.get("x-harbor-embed-origin") !== config.origin
  )
    denied();
  const state = await refresh(env, row);
  if (state !== "Admitted")
    throw new LaunchRequestError(
      state === "Provider unavailable" ? 503 : 403,
      state + " · " + seat.proctor.support,
    );
  return { id: row.id, origin: config.origin };
}

export async function monitor(env: Store, attempt: string, finish = false) {
  const row = await env.HARBOR_DB.prepare("SELECT * FROM proctor_sessions WHERE attempt=?")
    .bind(attempt)
    .first<Session>();
  if (!row || row.state === "Finished") return row?.state;
  if (finish || Date.now() - Date.parse(row.checked) > 30000) return refresh(env, row, finish);
  return row.state;
}

// A copied bootstrap token or content URL cannot transfer an admitted seat.
export async function requireOwner(
  env: { HARBOR_DB: D1Database; BOOTSTRAP_SIGNING_SECRET: string },
  request: Request,
  attempt: string,
) {
  const owner = await env.HARBOR_DB.prepare(
    "SELECT tenant,learner,id,assignment FROM proctor_sessions WHERE attempt=?",
  )
    .bind(attempt)
    .first<{ tenant: string; learner: string; id: string; assignment: string }>();
  if (!owner) return;
  const { learner } = await frameIdentity(env, request, owner.id, owner.assignment);
  if (owner.tenant !== learner.tenantId || owner.learner !== learner.id) denied();
}

export async function review(c: AppContext) {
  const body = await readJsonObject(c.req.raw);
  if (typeof body.sessionId !== "string") denied();
  const db = c.env.HARBOR_DB;
  const row = await db
    .prepare("SELECT * FROM proctor_sessions WHERE id=?")
    .bind(body.sessionId)
    .first<Session>();
  if (!row) denied();
  const config = pinned(c.env, row.tenant, row.binding);
  await authenticate(config, c.req.header("Authorization") ?? null);
  const conclusion = body.conclusion;
  if (
    body.accountId !== config.account ||
    typeof conclusion !== "string" ||
    !["accepted", "rejected", "unknown"].includes(conclusion) ||
    (body.warnings !== undefined && !Array.isArray(body.warnings))
  )
    denied();
  const count = Array.isArray(body.warnings) ? body.warnings.length : 0;
  // Keep only a review reference. Never persist URLs, notes, IDs from documents or media.
  const incident =
    row.incident ?? (count || conclusion !== "accepted" ? crypto.randomUUID() : null);
  const changed = conclusion !== row.conclusion || count !== row.warnings;
  if (changed)
    await db
      .prepare(
        "UPDATE proctor_sessions SET conclusion=?,warnings=?,incident=?,state=CASE WHEN attempt IS NULL AND ?='rejected' THEN 'Declined' ELSE state END,disposition=NULL,reviewer=NULL,reviewed=NULL WHERE id=?",
      )
      .bind(conclusion, count, incident, conclusion, row.id)
      .run();
  return Response.json({ received: true });
}
