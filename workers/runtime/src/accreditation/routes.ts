import type {
  AccreditationWorkspace,
  ReviewEntry,
  ReviewCycle,
  CycleDefinition,
} from "@harbor/attempt-protocol";
import { readStaffPrincipal } from "../staff/authorization";
import { reject } from "../institution/catalog";
import type { AppContext } from "../routes/hono-utils";
import { readJsonObject } from "../routes/route-request-utils";
import { programs, sources } from "./sources";
import { change, definition, field } from "./workflow";
import { register, previewFramework } from "./register";
import { publishIndex, downloadIndex } from "./bundle";

async function events(db: D1Database, id: string) {
  const records = await db
    .prepare("SELECT id,code,actor,at,payload FROM accreditation_events WHERE cycle=? ORDER BY id")
    .bind(id)
    .all<{ id: number; code: string; actor: string; at: string; payload: string }>();
  return records.results.map(({ payload, ...entry }): ReviewEntry => ({
    ...entry,
    ...JSON.parse(payload),
  }));
}
export async function accreditation(c: AppContext) {
  c.header("Cache-Control", "private, no-store");
  const db = c.env.HARBOR_DB,
    staff = await readStaffPrincipal(c.req.raw, c.env),
    tenant = staff.tenantId,
    actor = staff.learnerId;
  const choices = await programs(db, staff);
  const b = await readJsonObject(c.req.raw);
  const selection = b.program ? choices.find((p) => p.id === b.program) : choices[0];
  if (!selection) reject("Program access required.", 403);
  const { role, id: program } = selection,
    chair = role === "Chair",
    reader = role === "Reader";
  const op = field(b.operation, "operation"),
    now = new Date().toISOString(),
    today = now.slice(0, 10);
  if (!chair && !["view", "download", ...(reader ? [] : ["record"])].includes(op))
    reject("Committee chair required.", 403);
  const list = async () =>
    (
      await db
        .prepare(
          "SELECT id,edition,created,json_extract(definition,'$.name') name FROM accreditation_cycles WHERE tenant=? AND program=? AND (?=0 OR EXISTS(SELECT 1 FROM accreditation_editions e WHERE e.cycle=accreditation_cycles.id)) ORDER BY created DESC,rowid DESC",
        )
        .bind(tenant, program, Number(reader))
        .all<AccreditationWorkspace["cycles"][number]>()
    ).results;
  const read = async (id: string): Promise<ReviewCycle> => {
    const record = await db
      .prepare(
        "SELECT id,previous,definition,reviewer,created FROM accreditation_cycles WHERE tenant=? AND program=? AND id=?",
      )
      .bind(tenant, program, id)
      .first<{
        id: string;
        previous: string | null;
        definition: string;
        reviewer: string;
        created: string;
      }>();
    if (!record) reject("Cycle unavailable.", 404);
    const { definition, ...metadata } = record;
    return { ...metadata, ...(JSON.parse(definition) as CycleDefinition) };
  };
  let cycles = await list(),
    preview: AccreditationWorkspace["preview"];
  let key = typeof b.cycle === "string" && b.cycle ? b.cycle : cycles[0]?.id;
  if (key && !cycles.some((s) => s.id === key)) reject("Cycle unavailable.", 404);
  const append = (cycle: string, code: string, data: object) =>
    db
      .prepare("INSERT INTO accreditation_events(cycle,code,actor,at,payload) VALUES(?,?,?,?,?)")
      .bind(cycle, code, actor, now, JSON.stringify(data));
  if (op === "member") {
    const person = field(b.actor, "institutional account ID");
    if (
      !(await db
        .prepare("SELECT 1 FROM harbor_learners WHERE id=? AND tenant_id=?")
        .bind(person, tenant)
        .first())
    )
      reject("Account outside institution.");
    if (b.role === "Revoke")
      await db
        .prepare(
          "UPDATE accreditation_members SET revoked=? WHERE tenant=? AND program=? AND actor=?",
        )
        .bind(now, tenant, program, person)
        .run();
    else if (b.role === "Reader" || b.role === "Contributor")
      await db
        .prepare("INSERT OR REPLACE INTO accreditation_members VALUES(?,?,?,?,?,?,NULL)")
        .bind(tenant, program, person, b.role, actor, now)
        .run();
    else reject("Choose a committee role.");
  } else if (op === "preview" || op === "create") {
    const raw = field(b.raw, "framework", 200000);
    const previous = b.previous ? await read(field(b.previous, "previous cycle")) : undefined;
    preview = previewFramework(raw, previous?.receipt.requirements ?? []);
    if (op === "create") {
      if (b.approved !== "yes" || b.preview !== JSON.stringify(preview))
        reject("Review this import and approve its crosswalk first.", 409);
      const def = definition(b, preview, raw);
      key = crypto.randomUUID();
      const writes = [
        db
          .prepare("INSERT INTO accreditation_cycles VALUES(?,?,?,?,?,?,?,?)")
          .bind(
            key,
            tenant,
            program,
            def.edition,
            previous?.id ?? null,
            JSON.stringify(def),
            actor,
            now,
          ),
      ];
      if (previous) {
        const prior = await events(db, previous.id);
        for (const r of preview.requirements) {
          for (const old of r.previous) {
            writes.push(
              append(key, r.code, {
                action: "Crosswalk",
                origin: previous.id,
                reason: old + " → " + r.code + " · " + field(b.reason, "crosswalk rationale"),
              }),
            );
            for (const link of prior.filter((e) => e.code === old && e.action === "Link")) {
              const { id, actor: _, at: __, code: ___, ...data } = link;
              writes.push(
                append(key, r.code, {
                  ...data,
                  reason: "Candidate from " + old + " · " + link.reason,
                  origin: previous.id + "#" + id,
                }),
              );
            }
          }
        }
      }
      await db.batch(writes);
      cycles = await list();
      preview = undefined;
    }
  } else if (!["view", "record", "publish", "download"].includes(op)) reject("Unknown operation.");
  if (!key && ["record", "publish", "download"].includes(op)) reject("Choose a cycle.");
  const cycle = key ? await read(key) : undefined;
  const catalog = reader && op !== "download" ? [] : await sources(db, tenant, program);
  if (op === "download" && key)
    return downloadIndex(db, key, field(b.id, "edition"), catalog, today);
  const history = cycle && !reader ? await events(db, cycle.id) : [];
  let rows = cycle && !reader ? register(cycle, history, catalog, today) : [];
  if (op === "record" && cycle) {
    if (!chair && !["Link", "Map", "Submit action"].includes(String(b.action)))
      reject("Committee chair required.", 403);
    const row = rows.find((r) => r.requirement.code === b.code);
    if (!row) reject("Unknown requirement.");
    const payload = change(b, row, cycle, catalog, today);
    await append(cycle.id, row.requirement.code, payload).run();
    rows = register(cycle, await events(db, cycle.id), catalog, today);
  }
  if (op === "publish" && cycle) {
    if (b.approved !== "yes") reject("Approve the external index first.");
    await publishIndex(db, cycle, rows, actor, now);
  }
  const editions = key
    ? (
        await db
          .prepare(
            "SELECT id,created FROM accreditation_editions WHERE cycle=? ORDER BY created DESC",
          )
          .bind(key)
          .all<{ id: string; created: string }>()
      ).results
    : [];
  const members = chair
    ? (
        await db
          .prepare(
            "SELECT actor,role FROM accreditation_members WHERE program=? AND tenant=? AND revoked IS NULL ORDER BY actor",
          )
          .bind(program, tenant)
          .all<{ actor: string; role: string }>()
      ).results
    : [];
  return c.json({
    programs: choices,
    selected: key,
    role,
    program,
    cycles,
    cycle: reader ? undefined : cycle,
    rows,
    preview,
    sources: catalog,
    members,
    editions,
  } satisfies AccreditationWorkspace);
}
