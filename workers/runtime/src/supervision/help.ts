import { conversation } from "../support/intake";
import { monitor } from "../proctor/sessions";
import { allowsHelp } from "./access";
import type { HelpState } from "@harbor/attempt-protocol";
import { LaunchRequestError } from "../launch/create-preview-attempt";
import { requireHarborSessionContext } from "../routes/auth/session";
import type { AppContext } from "../routes/hono-utils";
import { readAttemptIdParam } from "../routes/route-params";
import { readJsonObject } from "../routes/route-request-utils";
import { schedule, seatFor } from "../scheduling/store";
import { liveAttempt } from "./watch";

export async function help(c: AppContext) {
  const db = c.env.HARBOR_DB,
    attempt = readAttemptIdParam(c);
  const body = await readJsonObject(c.req.raw);
  const entry = await db
    .prepare(
      "SELECT assignment_id,actor_id,(SELECT tenant_id FROM harbor_learners WHERE id=actor_id) tenant FROM attempt_entries WHERE id=? AND actor_kind='student-learner'",
    )
    .bind(attempt)
    .first<{ assignment_id: string | null; actor_id: string; tenant: string }>();
  if (!entry?.assignment_id) throw new LaunchRequestError(403, "Attempt unavailable");
  const assignment = entry.assignment_id;
  if (!(await allowsHelp(c.env.BOOTSTRAP_SIGNING_SECRET, attempt, body.access))) {
    const auth = await requireHarborSessionContext(c.req.raw, c.env);
    if (auth.learner.id !== entry.actor_id)
      throw new LaunchRequestError(403, "This session cannot access that attempt.");
  }
  const state = await liveAttempt(c.env, attempt);
  if (state.transferredAt && body.transferredAt !== state.transferredAt)
    throw new LaunchRequestError(409, "Workstation changed");
  const now = new Date().toISOString();
  if (!Number.isSafeInteger(body.pending) || Number(body.pending) < 0)
    throw new LaunchRequestError(400, "Invalid pending count");
  await db
    .prepare(
      "INSERT OR REPLACE INTO exam_signals(attempt_id,seen_at,pending,submitting) VALUES(?,?,?,?)",
    )
    .bind(attempt, now, Number(body.pending), Number(body.submitting === true))
    .run();
  const previous = await db
    .prepare(
      "SELECT id,acknowledged,resolved FROM exam_incidents WHERE attempt_id=? AND category='Student help' ORDER BY opened DESC LIMIT 1",
    )
    .bind(attempt)
    .first<{ id: string; acknowledged: string | null; resolved: string | null }>();
  let help: HelpState["help"] = !previous
    ? null
    : previous.resolved
      ? "Resolved"
      : previous.acknowledged
        ? "Acknowledged"
        : "Sent";
  let source = previous?.id;
  if (body.request === true && (!previous || previous.resolved) && state.status !== "submitted") {
    const { live } = await schedule(db, assignment);
    const room = live ? seatFor(live, entry.actor_id).name : "Assignment";
    source = crypto.randomUUID();
    await db
      .prepare(
        "INSERT INTO exam_incidents(id,assignment_id,room,learner_id,attempt_id,category,reporter,opened,notes) VALUES(?,?,?,?,?,'Student help',?,?,'')",
      )
      .bind(source, assignment, room, entry.actor_id, attempt, entry.actor_id, now)
      .run();
    help = "Sent";
  }
  const ticket =
    entry.tenant && (body.request === true || body.thread === true)
      ? await conversation(
          db,
          entry.tenant,
          entry.actor_id,
          assignment,
          body.request === true
            ? {
                symptom: typeof body.symptom === "string" ? body.symptom : "Other",
                urgency: state.status === "submitted" ? "Routine" : "Timed interruption",
                attempt,
                source,
              }
            : undefined,
        )
      : undefined;
  const proctor = await monitor(c.env, attempt);
  let continuity: string | undefined;
  if (proctor && proctor !== "Admitted" && state.status !== "submitted") {
    const { live } = await schedule(db, assignment);
    const info = live?.seats[entry.actor_id]?.proctor;
    if (info)
      continuity = "Proctor connection interrupted. " + info.continuity + " · " + info.support;
  }
  return Response.json(
    {
      contactAt: now,
      ticket,
      continuity,
      help,
      paused: state.paused,
      revision: state.revision,
    } satisfies HelpState,
    { headers: { "cache-control": "no-store" } },
  );
}
