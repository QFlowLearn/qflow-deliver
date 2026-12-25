import { withAssignment, type InstructorContext } from "../context";
import { readJsonObject } from "../../route-request-utils";
import { parsePlan } from "../../../scheduling/check";
import { workspace } from "../../../scheduling/workspace";
import { LaunchRequestError } from "../../../launch/create-preview-attempt";

export function handleSchedule(c: InstructorContext) {
  return withAssignment(c, async (scope, id) => {
    const actor = c.get("staffActor").actorId;
    if (c.req.method === "GET") return c.json(await workspace(scope, id, actor, "read"));
    const body = await readJsonObject(c.req.raw);
    const action = body.action;
    if (action !== "save" && action !== "preview" && action !== "publish")
      throw new LaunchRequestError(400, "Select a schedule action");
    return c.json(await workspace(scope, id, actor, action, parsePlan(body.plan)));
  });
}
