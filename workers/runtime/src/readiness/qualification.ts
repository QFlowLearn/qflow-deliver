import {
  accessDimensions,
  accessResults,
  type AccessReview,
  type AccessScenario,
  type AccessMatrix,
} from "@harbor/attempt-protocol";
import { reject } from "../institution/catalog";
import { readStaffPrincipal } from "../staff/authorization";
import type { AppContext } from "../routes/hono-utils";
import { readJsonObject } from "../routes/route-request-utils";

function required(v: unknown, label: string, max = 160) {
  if (typeof v !== "string" || !v.trim() || v.trim().length > max)
    reject("Enter " + label + " (up to " + max + " characters).");
  return v.trim();
}
function dependencies(value: unknown) {
  const parts = required(value, "dependencies", 500)
    .split(",")
    .map((s) => s.trim());
  if (
    parts.some((p) => !/^[-a-zA-Z0-9_. ]{1,48}=[^=,]{1,80}$/.test(p)) ||
    new Set(parts.map((p) => p.split("=")[0].toLowerCase().trim())).size !== parts.length
  )
    reject("Use distinct name=version pairs separated by commas.");
  return parts.map((p) => {
    const [name, version] = p.split("=");
    return name.trim().toLowerCase() + "=" + version.trim();
  });
}
type Event = { id: number; scenario: string; actor: string; recorded: string; entry: string };
export function matrix(events: Event[]): AccessMatrix {
  const versions = new Map<string, string>(),
    history: AccessReview[] = [],
    latest = new Map<string, AccessReview>(),
    lastChange = new Map<string, number>();
  for (const { entry, ...meta } of events) {
    const data = JSON.parse(entry);
    if (!meta.scenario) {
      const [key, version] = data.dependency.split("=");
      versions.set(key, version);
      lastChange.set(key, meta.id);
    } else {
      const review: AccessReview = { ...data, ...meta };
      for (const d of review.dependencies) {
        const [k, v] = d.split("=");
        if (!versions.has(k)) versions.set(k, v);
      }
      history.push(review);
      latest.set(meta.scenario, review);
    }
  }
  const rows = Array.from(latest.values(), (r) => ({
    ...r,
    changed: r.dependencies.filter((p) => (lastChange.get(p.split("=")[0]) ?? 0) > r.id),
  }));
  return { versions: Object.fromEntries(versions), history, rows };
}
export async function qualification(c: AppContext) {
  c.header("Cache-Control", "private, no-store");
  const staff = await readStaffPrincipal(c.req.raw, c.env);
  if (
    !staff.grants.some((g) => g.role === "tenant-administrator" && !g.assignmentId && !g.delegation)
  )
    reject("Institution administrator required.", 403);
  const db = c.env.HARBOR_DB;
  const events = (
    await db
      .prepare(
        "SELECT id,actor,recorded,scenario,entry FROM accessibility_reviews WHERE tenant=? ORDER BY id",
      )
      .bind(staff.tenantId)
      .all<Event>()
  ).results;
  const view = matrix(events);
  const b = await readJsonObject(c.req.raw);
  if (b.operation === "view") return c.json(view);
  let scenario = "",
    entry;
  if (b.operation === "dependency") {
    const list = dependencies(b.dependencies),
      [key, v] = list[0].split("=");
    if (list.length !== 1 || !Object.hasOwn(view.versions, key) || view.versions[key] === v)
      reject("Choose one existing dependency and enter its new version.");
    entry = { dependency: list[0] };
  } else if (b.operation === "review") {
    const old = view.rows.find((r) => r.scenario === b.scenario);
    if (b.scenario && !old) reject("Unknown configuration.");
    scenario = old?.scenario ?? crypto.randomUUID();
    const dimensions = Object.fromEntries(
      Object.entries(accessDimensions).map(([k, label]) => [
        k,
        required(old ? old[k as keyof AccessScenario] : b[k], label),
      ]),
    );
    const status = accessResults.find((s) => s === b.status);
    if (!status) reject("Choose a result.");
    const date = required(b.date, "review date");
    if (
      !/^\d{4}-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date ||
      date > new Date().toISOString().slice(0, 10) ||
      (old && date < old.date)
    )
      reject("Check the review date.");
    const deps = dependencies(b.dependencies);
    for (const pair of deps) {
      const [k, v] = pair.split("=");
      if (Object.hasOwn(view.versions, k) && view.versions[k] !== v)
        reject("Update the dependency version first for " + k + ".");
    }
    if (old?.dependencies.some((d) => !deps.some((p) => p.split("=")[0] === d.split("=")[0])))
      reject("Retain all dependencies for a retest.");
    const problem = status === "Blocked" || status === "Alternative available";
    const tested = status !== "Untested";
    if (tested && b.manual !== "yes")
      reject("A person must complete the task before recording a result.");
    entry = {
      ...dimensions,
      status,
      date,
      dependencies: deps,
      independent: tested && b.independent === "yes",
      owner: required(b.owner, "evidence owner"),
      build: required(b.build, "build"),
      evidence: tested ? required(b.evidence, "private evidence reference") : "",
      limitation: problem || b.limitation ? required(b.limitation, "limitation", 500) : "",
      remediation:
        problem || b.remediation ? required(b.remediation, "fix or alternative", 500) : "",
    };
  } else return reject("Unknown qualification operation.");
  const event = {
    scenario,
    entry: JSON.stringify(entry),
    recorded: new Date().toISOString(),
    actor: staff.learnerId,
  };
  const result = await db
    .prepare(
      "INSERT INTO accessibility_reviews(tenant,actor,recorded,scenario,entry) VALUES(?,?,?,?,?)",
    )
    .bind(staff.tenantId, event.actor, event.recorded, scenario, event.entry)
    .run();
  return c.json(matrix([...events, { ...event, id: result.meta.last_row_id }]));
}
