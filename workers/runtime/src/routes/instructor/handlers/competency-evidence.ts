import { withInstructorScope, type InstructorContext } from "../context";
import { LaunchRequestError } from "../../../launch/create-preview-attempt";
import { readJsonObject, readRequiredString } from "../../route-request-utils";
import { competencyPacket } from "../../../reports/competency-packet";
import { evidenceCatalog, evidenceSnapshot, selectEvidence } from "../services/competency-evidence";
import { respondZipAttachment } from "./reporting-responses";
import type { EvidenceWorkspace } from "@harbor/attempt-protocol";

function field(value: unknown, limit: number) {
  const result = readRequiredString(value, "Action, responsible role and follow-up are required.");
  if (result.length > limit) throw new LaunchRequestError(400, "Action or role is too long.");
  return result;
}
export function handleCompetencyEvidence(c: InstructorContext) {
  c.header("Cache-Control", "private, no-store");
  return withInstructorScope(c, async ({ db, tenantId }) => {
    const visible = c.get("staffVisibleAssignmentIds");
    const programs =
      visible === null ? null : c.get("staffGrants").flatMap((g) => (g.program ? [g.program] : []));
    const annualAccess = programs === null || programs.length > 0;
    const input = c.req.method === "GET" ? {} : await readJsonObject(c.req.raw);
    const annual = typeof input.operation === "string" && input.operation.startsWith("annual-");
    const annualCatalog = c.req.method === "GET" && c.req.query("annual") === "1";
    if ((annual || annualCatalog) && !annualAccess)
      throw new LaunchRequestError(403, "Annual review access required.");
    if (!annual && !annualCatalog && visible?.length === 0)
      throw new LaunchRequestError(403, "Assignment results access required.");
    const scopeIds =
      programs && (annual || annualCatalog)
        ? (
            await db
              .prepare(
                "SELECT DISTINCT assignment FROM effective_advising_courses WHERE program IN (SELECT value FROM json_each(?))",
              )
              .bind(JSON.stringify(programs))
              .all<{ assignment: string }>()
          ).results.map((r) => r.assignment)
        : visible;
    const { catalog, inventories } = await evidenceCatalog(db, tenantId, scopeIds);
    if (programs && (annual || annualCatalog)) {
      catalog.sections = catalog.sections.filter((s) => programs.includes(s.id));
      catalog.assignments = catalog.assignments.map((a) => ({
        ...a,
        sections: a.sections.filter((id) => programs.includes(id)),
      }));
    }
    if (c.req.method === "GET")
      return c.json({ ...catalog, annualAccess: programs === null || annualCatalog });
    if (annual)
      return (await import("../services/annual")).annual(
        db,
        tenantId,
        c.get("staffActor").actorId,
        { catalog, inventories },
        input,
        programs,
      );
    const selection = selectEvidence(catalog, input);
    // Reopening the same selection in another order must find the same decisions and editions.
    const scope = JSON.stringify({
      ...selection.filter,
      assignmentIds: [...selection.filter.assignmentIds].sort(),
    });
    const minimum = catalog.minimum;
    if (input.operation === "download") {
      const packet = await db
        .prepare(
          "SELECT id,packet FROM competency_packets WHERE tenant_id=? AND scope=? AND minimum_learners>=? AND id=?",
        )
        .bind(tenantId, scope, minimum, field(input.packetId, 60))
        .first<{ id: string; packet: number[] }>();
      if (!packet) throw new LaunchRequestError(404, "Packet unavailable for this scope.");
      return respondZipAttachment(new Uint8Array(packet.packet), packet.id + ".zip");
    }
    const snapshot = await evidenceSnapshot(db, selection, inventories);
    if (input.operation === "export") {
      const id = "evidence-" + crypto.randomUUID();
      const bytes = await competencyPacket(snapshot, id);
      await db
        .prepare(
          "INSERT INTO competency_packets(id,tenant_id,scope,minimum_learners,created_at,packet) VALUES(?,?,?,?,?,?)",
        )
        .bind(id, tenantId, scope, minimum, snapshot.generatedAt, bytes)
        .run();
      return respondZipAttachment(bytes, id + ".zip");
    }
    if (input.operation === "action") {
      const follow = field(input.followUp, 255);
      if (!catalog.assignments.some((a) => a.id === follow))
        throw new LaunchRequestError(403, "Follow-up assignment outside reporting scope.");
      await db
        .prepare(
          "INSERT INTO competency_actions(tenant_id,scope,action,responsible_role,follow_up,recorded_by,created_at) VALUES(?,?,?,?,?,?,?)",
        )
        .bind(
          tenantId,
          scope,
          field(input.action, 1000),
          field(input.role, 120),
          follow,
          c.get("staffActor").actorId,
          snapshot.generatedAt,
        )
        .run();
    } else if (input.operation !== "compare")
      throw new LaunchRequestError(400, "Unknown evidence operation.");
    const actions = await db
      .prepare(
        "SELECT action,responsible_role role,follow_up followUp,created_at date FROM competency_actions WHERE tenant_id=? AND scope=? AND follow_up IN (SELECT value FROM json_each(?)) ORDER BY id DESC",
      )
      .bind(tenantId, scope, JSON.stringify(catalog.assignments.map((a) => a.id)))
      .all<EvidenceWorkspace["actions"][number]>();
    const packets = await db
      .prepare(
        "SELECT id,created_at date FROM competency_packets WHERE tenant_id=? AND scope=? AND minimum_learners>=? ORDER BY created_at DESC",
      )
      .bind(tenantId, scope, minimum)
      .all<EvidenceWorkspace["packets"][number]>();
    return c.json({
      ...snapshot,
      actions: actions.results,
      packets: packets.results,
    } satisfies EvidenceWorkspace);
  });
}
