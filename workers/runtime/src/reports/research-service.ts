import {
  researchVersion,
  type AnnualFilter,
  type ResearchReport,
  type ResearchQuestion,
} from "@harbor/attempt-protocol";
import { listing, parse } from "../routes/instructor/services/annual";
import { evidenceCatalog, programCatalog } from "../routes/instructor/services/competency-evidence";
import {
  respondZipAttachment,
  respondCsvAttachment,
} from "../routes/instructor/handlers/reporting-responses";
import { LaunchRequestError } from "../launch/create-preview-attempt";
import { readActiveStaffGrants } from "../staff/store";
import { allowsGrant } from "../staff/permissions";
import { analyze } from "./research";
import { packet } from "./research-packet";
import { buildCsv } from "./csv";

type Saved = Pick<
  ResearchQuestion,
  "id" | "title" | "minimum" | "owner" | "hour" | "zone" | "enabled" | "destination"
> & { tenant: string; selection: string; last_day: string | null };
type Base = Awaited<ReturnType<typeof evidenceCatalog>>;
const fail = (status: number, reason: string): never => {
  throw new LaunchRequestError(status, reason);
};
function scope(filter: AnnualFilter, programs: string[] | null) {
  return (
    !programs ||
    [filter.program, ...filter.periods.flatMap((p) => [p.program, p.exclude, p.cohort])].every(
      (k) => !k || programs.includes(k),
    )
  );
}
async function allowed(db: D1Database, tenant: string, actor: string, now: string) {
  const grants = await readActiveStaffGrants(db, tenant, actor, Date.parse(now));
  return grants.some((g) => !g.assignmentId && allowsGrant(g, "results.read"))
    ? null
    : grants.flatMap((g) => (g.program ? [g.program] : []));
}
async function identifiers(db: D1Database, tenant: string, actor: string, f: AnnualFilter) {
  const rows = await db
    .prepare(
      "SELECT program FROM research_identifiers WHERE tenant=? AND actor=? AND julianday(expires)>julianday('now')",
    )
    .bind(tenant, actor)
    .all<{ program: string }>();
  return f.periods.every((p) => rows.results.some((r) => r.program === p.program));
}
async function approved(db: D1Database, q: Saved, recipient: string, now: string) {
  if (recipient === q.owner) return true;
  return (
    !!(await db
      .prepare("SELECT 1 FROM research_destinations WHERE tenant=? AND recipient=?")
      .bind(q.tenant, recipient)
      .first()) && scope(JSON.parse(q.selection), await allowed(db, q.tenant, recipient, now))
  );
}
async function calculate(
  db: D1Database,
  q: Saved,
  base: Base,
  list: Awaited<ReturnType<typeof listing>>,
) {
  const filter = parse(JSON.parse(q.selection), list, base, true);
  if (JSON.parse(q.selection).method !== researchVersion)
    fail(409, "Method changed. Save a new question.");
  if (base.catalog.minimum !== q.minimum)
    fail(409, "Disclosure policy changed. Save a new question.");
  const prior = await db
    .prepare(
      "SELECT id,snapshot FROM research_editions WHERE question=? ORDER BY cutoff DESC,rowid DESC LIMIT 1",
    )
    .bind(q.id)
    .first<{ id: string; snapshot: string }>();
  return analyze(
    db,
    q.tenant,
    base,
    list,
    filter,
    prior ? JSON.parse(prior.snapshot) : null,
    prior?.id ?? null,
  );
}
async function publish(
  db: D1Database,
  q: Saved,
  data: ResearchReport,
  now: string,
  recipient: string,
) {
  const id = "research-" + crypto.randomUUID();
  const bytes = await packet(data, id, q.title, now);
  await db
    .prepare("INSERT INTO research_editions VALUES(?,?,?,?,?,?,?)")
    .bind(id, q.id, now, data.prior, JSON.stringify(data), bytes, recipient)
    .run();
  return id;
}
export async function research(
  db: D1Database,
  tenant: string,
  owner: string,
  base: Base,
  list: Awaited<ReturnType<typeof listing>>,
  input: Record<string, unknown>,
  programs: string[] | null,
) {
  const now = new Date().toISOString(),
    op = input.operation,
    minimum = base.catalog.minimum;
  const reply = (o: unknown) =>
    Response.json(o, { headers: { "Cache-Control": "private, no-store" } });
  if (op === "annual-research-save") {
    const filter = parse(input.filter, list, base, true);
    if (typeof input.title !== "string" || !input.title.trim() || input.title.length > 120)
      return fail(400, "Name the research question.");
    const id = crypto.randomUUID();
    await db
      .prepare(
        "INSERT INTO research_questions(id,tenant,owner,title,selection,minimum,created) VALUES(?,?,?,?,?,?,?)",
      )
      .bind(
        id,
        tenant,
        owner,
        input.title.trim(),
        JSON.stringify({ ...filter, method: researchVersion }),
        minimum,
        now,
      )
      .run();
    return reply({ id });
  }
  const saved = (
    await db
      .prepare("SELECT * FROM research_questions WHERE tenant=? AND owner=? ORDER BY created DESC")
      .bind(tenant, owner)
      .all<Saved>()
  ).results.filter((q) => scope(JSON.parse(q.selection), programs));
  if (op === "annual-research-list") {
    const questions: ResearchQuestion[] = [];
    const editions = (
      await db
        .prepare(
          "SELECT e.question,e.id,e.cutoff,e.destination,q.owner,q.title,q.minimum,q.selection FROM research_editions e JOIN research_questions q ON q.id=e.question WHERE q.tenant=?1 AND (q.owner=?2 OR (e.destination=?2 AND EXISTS(SELECT 1 FROM research_destinations WHERE tenant=?1 AND recipient=?2))) AND q.minimum>=?3 ORDER BY cutoff DESC",
        )
        .bind(tenant, owner, minimum)
        .all<{
          question: string;
          id: string;
          cutoff: string;
          destination: string;
          owner: string;
          title: string;
          selection: string;
        }>()
    ).results.filter((e) => scope(JSON.parse(e.selection), programs));
    const runs = (
      await db
        .prepare(
          "SELECT r.question,r.at,r.status FROM research_runs r JOIN research_questions q ON r.question=q.id WHERE q.tenant=? AND q.owner=? ORDER BY r.id DESC",
        )
        .bind(tenant, owner)
        .all<{ at: string; status: string; question: string }>()
    ).results;
    for (const q of saved) {
      const filter = JSON.parse(q.selection);
      questions.push({
        ...q,
        filter,
        identifiers: await identifiers(db, tenant, owner, filter),
        editions: editions.filter((e) => e.question === q.id),
        runs: runs.filter((r) => r.question === q.id),
      });
    }
    const destinations = (
      await db
        .prepare("SELECT recipient,label FROM research_destinations WHERE tenant=?")
        .bind(tenant)
        .all()
    ).results;
    const alerts =
      programs === null
        ? (
            await db
              .prepare(
                "SELECT r.at,r.status,q.owner FROM research_runs r JOIN research_questions q ON q.id=r.question WHERE q.tenant=? AND r.edition IS NULL ORDER BY r.id DESC LIMIT 20",
              )
              .bind(tenant)
              .all()
          ).results
        : [];
    return reply({
      questions,
      destinations,
      alerts,
      inbox: editions
        .filter((e) => e.destination === owner && e.owner !== owner)
        .map(({ title, id, cutoff }) => ({ title, id, cutoff })),
      version: researchVersion,
    });
  }
  if (op === "annual-research-download") {
    const file = await db
      .prepare(
        "SELECT q.*,e.destination recipient,e.packet FROM research_editions e JOIN research_questions q ON q.id=e.question WHERE e.id=? AND q.tenant=? AND q.minimum>=?",
      )
      .bind(String(input.id), tenant, minimum)
      .first<Saved & { recipient: string; packet: ArrayBuffer }>();
    if (
      !file ||
      !scope(JSON.parse(file.selection), programs) ||
      (file.owner !== owner &&
        (file.recipient !== owner || !(await approved(db, file, owner, now))))
    )
      return fail(403, "Edition unavailable.");
    return respondZipAttachment(new Uint8Array(file.packet), String(input.id) + ".zip");
  }
  const q = saved.find((q) => q.id === input.id);
  if (!q) return fail(403, "Question unavailable.");
  if (op === "annual-research-pause") {
    await db.prepare("UPDATE research_questions SET enabled=0 WHERE id=?").bind(q.id).run();
    return reply({ paused: true });
  }
  if (op === "annual-research-schedule") {
    const { zone, hour, destination } = input;
    if (
      typeof zone !== "string" ||
      !zone ||
      typeof hour !== "number" ||
      !Number.isInteger(hour) ||
      hour < 0 ||
      hour > 23 ||
      typeof destination !== "string" ||
      !(await approved(db, q, destination, now))
    )
      return fail(400, "Check the delivery hour, destination and recipient access.");
    try {
      new Intl.DateTimeFormat("en", { timeZone: zone });
    } catch {
      return fail(400, "Choose a valid time zone.");
    }
    await calculate(db, q, base, list);
    await db
      .prepare("UPDATE research_questions SET enabled=1,zone=?,hour=?,destination=? WHERE id=?")
      .bind(zone, hour, destination, q.id)
      .run();
    return reply({ enabled: true });
  }
  const { data, populations } = await calculate(db, q, base, list);
  if (op === "annual-research-preview") return reply(data);
  if (op === "annual-research-publish") {
    if (input.revision !== data.revision || input.prior !== data.prior)
      return fail(409, "Preview the latest sources and comparison before publishing.");
    return reply({ id: await publish(db, q, data, now, owner) });
  }
  if (op === "annual-research-identifiers") {
    if (!(await identifiers(db, tenant, owner, data.review.filter)))
      return fail(403, "Separate records grant required.");
    return respondCsvAttachment(
      buildCsv([
        ["period", "learner", "selectedResult"],
        ...populations.flatMap((p, i) =>
          data.review.years[i].rows[0].counts
            ? [...p.selected].map(([result, learner]) => [i + 1, learner, result])
            : [],
        ),
      ]),
      "restricted-records.csv",
    );
  }
  return fail(400, "Unknown research action.");
}

export async function deliverResearch(db: D1Database, now: string) {
  const jobs = (await db.prepare("SELECT * FROM research_questions WHERE enabled=1").all<Saved>())
    .results;
  for (const q of jobs) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: q.zone!,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
    }).formatToParts(new Date(now));
    const part = (k: string) => parts.find((p) => p.type === k)!.value;
    const day = ["year", "month", "day"].map(part).join("-");
    if (day === q.last_day || Number(part("hour")) < q.hour!) continue;
    let edition: string | null = null,
      status = "Delivery paused · restore owner access and resume";
    try {
      const programs = await allowed(db, q.tenant, q.owner, now);
      if (scope(JSON.parse(q.selection), programs)) {
        status = "Delivery paused · check approved recipient and access";
        if (await approved(db, q, q.destination!, now)) {
          status = "Delivery paused · review sources and reporting policy";
          const base = await programCatalog(db, q.tenant, programs);
          const list = await listing(db, q.tenant, base);
          const { data } = await calculate(db, q, base, list);
          status = "Delivery paused · check storage and publish manually";
          edition = await publish(db, q, data, now, q.destination!);
          status = "Delivered to inbox";
        }
      }
    } catch {
      /* Keep diagnostics free of source and student data. */
    }
    await db.batch([
      db
        .prepare("UPDATE research_questions SET enabled=?,last_day=? WHERE id=?")
        .bind(Number(!!edition), day, q.id),
      db
        .prepare("INSERT INTO research_runs(question,at,status,edition) VALUES(?,?,?,?)")
        .bind(q.id, now, status, edition),
    ]);
  }
}
