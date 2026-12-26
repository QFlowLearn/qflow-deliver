import { withAssignment, type InstructorContext } from "../context";
import { readJsonObject } from "../../route-request-utils";
import { availableDecisions, record, worklist } from "../../../results/follow-up";
import { LaunchRequestError } from "../../../launch/create-preview-attempt";

export function handleFollowUp(c: InstructorContext) {
  c.header("Cache-Control", "private, no-store");
  return withAssignment(c, async ({ db, tenantId }, id) => {
    const actor = c.get("staffActor");
    async function load() {
      const visible =
        c.get("staffVisibleAssignmentIds") === null
          ? null
          : (
              await db
                .prepare(
                  "SELECT assignment_id FROM effective_grading_staff WHERE tenant_id=? AND learner_id=? AND role='scorer' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)",
                )
                .bind(tenantId, actor.actorId, new Date().toISOString())
                .all<{ assignment_id: string }>()
            ).results.map((r) => r.assignment_id);
      const list = await worklist(db, id, tenantId, visible);
      if (visible)
        for (const row of list.rows)
          for (const h of row.history)
            if (h.assignment && !visible.includes(h.assignment)) {
              delete h.check;
            }
      if (actor.actorId === "local-demo-staff")
        list.owners.push({ id: actor.actorId, name: actor.displayName ?? "Demo staff" });
      for (const row of list.rows) row.actions = availableDecisions(row, actor.actorId);
      return list;
    }
    const list = await load();
    if (c.req.method === "GET") return c.json(list);
    const b = await readJsonObject(c.req.raw);
    const row = list.rows.find((r) => r.learner === b.learner && r.key === b.key);
    if (!row) throw new LaunchRequestError(404, "Activity unavailable.");
    const at = new Date().toISOString();
    const event = record(row, list.owners, actor.actorId, b, at, list.zone);
    await db
      .prepare(
        "INSERT INTO follow_up_events(assignment_id,learner_id,activity,actor,at,snapshot) VALUES(?,?,?,?,?,?)",
      )
      .bind(id, row.learner, row.key, actor.actorId, at, JSON.stringify(event))
      .run();
    return c.json(await load());
  });
}
