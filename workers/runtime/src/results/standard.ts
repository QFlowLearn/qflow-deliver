import type { Decision } from "@harbor/attempt-protocol";
import { PublishInputError } from "../publish/publish-errors";
import type { PreparedQtiItem } from "../publish/qti-package-preparation";

export type Standard = {
  form?: string;
  edition: string;
  rules: { label: string; unit: "percent" | "points"; value: string; ids: string[] }[];
};
type Item = { item_id: string; score: number | null; max_score: number | null };

// Use decimal coefficients throughout, including the sum of individual credits.
// Percent comparisons require just two extra decimal places.
function decimal(n: number | string) {
  const [base, e] = String(n).split("e");
  const places = (base.split(".")[1]?.length ?? 0) - Number(e ?? 0);
  return {
    coefficient: BigInt(base.replace(".", "")) * 10n ** BigInt(Math.max(-places, 0)),
    places: Math.max(places, 0),
  };
}
export function sum(values: (number | string)[], percent?: string) {
  const terms = values.map(decimal);
  const scale = Math.max(0, ...terms.map((t) => t.places));
  const total = terms.reduce((a, t) => a + t.coefficient * 10n ** BigInt(scale - t.places), 0n);
  const multiplier = decimal(percent ?? 1);
  const value = total * multiplier.coefficient;
  const places = scale + multiplier.places + (percent ? 2 : 0);
  const digits = (value < 0n ? -value : value).toString().padStart(places + 1, "0");
  return (
    (value < 0n ? "-" : "") +
    (places
      ? (digits.slice(0, -places) + "." + digits.slice(-places)).replace(/\.?0+$/, "")
      : digits)
  );
}
export function evaluate(policy: Standard, items: Item[], revision: number): Decision {
  const byId = new Map(items.map((i) => [i.item_id, i]));
  const requirements: Decision["requirements"] = policy.rules.map(({ label, unit, value, ids }) => {
    const rows = ids.map((id) => byId.get(id));
    const missing = rows.some((r) => r?.score == null || r.max_score == null);
    const maximum = sum(rows.map((r) => r?.max_score ?? 0)),
      earned = sum(rows.map((r) => r?.score ?? 0));
    const boundary = unit === "percent" ? sum([maximum], value) : value;
    const less = (a: string) => sum([a, "-" + boundary]).startsWith("-");
    const reason = missing
      ? "Awaiting scores"
      : maximum === "0"
        ? "No counted points"
        : less(maximum)
          ? "Maximum below minimum. Faculty review required."
          : "";
    return {
      label,
      minimum: value + (unit === "percent" ? "%" : " points"),
      boundary,
      earned: missing ? "—" : earned,
      maximum,
      state: reason ? "Pending" : less(earned) ? "Below" : "Meets",
      reason,
    };
  });
  return {
    edition: policy.edition,
    revision,
    requirements,
    state: requirements.some((r) => r.state === "Pending")
      ? "Pending"
      : requirements.some((r) => r.state === "Below")
        ? "Below"
        : "Meets",
  };
}

export function standardFromPackage(
  items: readonly PreparedQtiItem[],
  adaptive: boolean,
): Standard | undefined {
  const markers = items.flatMap((item) => [
    ...new TextDecoder().decode(item.bytes).matchAll(/<!--qflow-standard:([\s\S]*?)-->/g),
  ]);
  if (!markers.length) return;
  function invalid(): never {
    throw new PublishInputError(
      422,
      "Restore the approved passing standard and its exact scored questions in Author.",
    );
  }
  if (adaptive || markers.length !== 1 || items.some((i) => i.adaptive || !i.maxScore)) invalid();
  try {
    const { form, edition, placements, rules } = JSON.parse(
      new TextDecoder().decode(Uint8Array.from(atob(markers[0][1]), (c) => c.charCodeAt(0))),
    );
    if (
      typeof form !== "string" ||
      !/^[a-f0-9]{64}$/.test(form) ||
      typeof edition !== "string" ||
      !/^[0-9a-f-]{36}$/.test(edition) ||
      !Array.isArray(placements) ||
      placements.length !== items.length ||
      !Array.isArray(rules) ||
      !rules.length ||
      rules.length > 100
    )
      invalid();
    const ids = placements.map((p) => {
      const item = items.find((i) => i.href === p.href);
      if (!item || item.maxScore !== p.points) return invalid();
      return item.id;
    });
    if (new Set(ids).size !== items.length) invalid();
    const policy: Standard = {
      form,
      edition,
      rules: rules.map(({ unit, label, value, members }, index) => {
        if (
          !["percent", "points"].includes(unit) ||
          typeof label !== "string" ||
          !label.trim() ||
          label.length > 250 ||
          typeof value !== "string" ||
          !/^\d{1,9}(\.\d{1,6})?$/.test(value) ||
          +value <= 0 ||
          (unit === "percent" && +value > 100) ||
          !Array.isArray(members) ||
          !members.length ||
          (!index && members.length !== ids.length) ||
          new Set(members).size !== members.length
        )
          invalid();
        return {
          unit,
          label,
          value,
          ids: members.map((n: number) => (Number.isInteger(n) && ids[n]) || invalid()),
        };
      }),
    };
    if (
      evaluate(
        policy,
        items.map((i) => ({ item_id: i.id, score: i.maxScore, max_score: i.maxScore })),
        0,
      ).state !== "Meets"
    )
      invalid();
    return policy;
  } catch {
    return invalid();
  }
}
export async function readStandard(db: D1Database, version: string, assignment?: string) {
  if (assignment) {
    const amendment = await db
      .prepare(
        "SELECT policy FROM standard_amendments WHERE assignment_id=? ORDER BY id DESC LIMIT 1",
      )
      .bind(assignment)
      .first<string>("policy");
    if (amendment) return JSON.parse(amendment) as Standard;
  }
  const row = await db
    .prepare(
      "SELECT json_extract(metadata_json,'$.passingStandard') AS policy FROM assessment_item_metadata WHERE assessment_version_id=? AND json_extract(metadata_json,'$.passingStandard') IS NOT NULL",
    )
    .bind(version)
    .first<{ policy: string }>();
  return row ? (JSON.parse(row.policy) as Standard) : undefined;
}
export function recordDecision(db: D1Database, id: string, d: Decision, at: string) {
  return db
    .prepare(
      "INSERT OR IGNORE INTO standard_decisions(result_id,revision,snapshot,recorded_at,edition) VALUES(?,?,?,?,?)",
    )
    .bind(id, d.revision, JSON.stringify(d), at, d.edition);
}
export async function firstDecision(db: D1Database, id: string) {
  const row = await db
    .prepare("SELECT assessment_version_id,assignment_id,status FROM attempt_results WHERE id=?")
    .bind(id)
    .first<{ assessment_version_id: string; assignment_id: string; status: string }>();
  if (!row || row.status !== "complete") return;
  const policy = await readStandard(db, row.assessment_version_id, row.assignment_id);
  if (!policy) return;
  const items = await db
    .prepare("SELECT item_id,score,max_score FROM attempt_result_items WHERE attempt_result_id=?")
    .bind(id)
    .all<Item>();
  await recordDecision(db, id, evaluate(policy, items.results, 0), new Date().toISOString()).run();
}
