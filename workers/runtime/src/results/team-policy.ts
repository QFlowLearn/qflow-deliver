import type { Correction } from "./team-scoring";
import { verifiedChoice } from "./score-amendment-options";
import { parseQtiXml, type QtiContentNode } from "@longsightgroup/qti3-core";
import type { TeamRules } from "@harbor/attempt-protocol";
import type { PreparedQtiItem } from "../publish/qti-package-preparation";
import { PublishInputError } from "../publish/publish-errors";
export type Question = {
  id: string;
  key: string;
  prompt: string;
  choices: { id: string; label: string }[];
  images: { src: string; alt: string }[];
};
export type Policy = TeamRules & { questions: Question[] };
export function teamPolicy(
  items: readonly PreparedQtiItem[],
  adaptive: boolean,
): Policy | undefined {
  const decoder = new TextDecoder();
  const markers = items.flatMap((i) => [
    ...decoder.decode(i.bytes).matchAll(/<!--qflow-teams:([\s\S]*?)-->/g),
  ]);
  if (!markers.length) return;
  function invalid(): never {
    throw new PublishInputError(
      422,
      "Restore the approved team schedule and fixed, one-point single-choice questions in Author.",
    );
  }
  try {
    if (markers.length !== 1 || adaptive) invalid();
    const { edition, credit, individual, feedback, explain, hrefs } = JSON.parse(
      decoder.decode(Uint8Array.from(atob(markers[0][1]), (c) => c.charCodeAt(0))),
    );
    if (
      typeof edition !== "string" ||
      !/^[-a-f0-9]{36}$/.test(edition) ||
      !Array.isArray(credit) ||
      !credit.length ||
      credit.length > 5 ||
      credit.some(
        (v, i) => !Number.isInteger(v) || v < 1 || v > 100 || (i > 0 && v >= credit[i - 1]),
      ) ||
      (individual !== null &&
        (!Number.isInteger(individual) || individual < 1 || individual > 99)) ||
      typeof feedback !== "boolean" ||
      typeof explain !== "boolean" ||
      !Array.isArray(hrefs) ||
      hrefs.length !== items.length ||
      new Set(hrefs).size !== items.length
    )
      invalid();
    const questions = hrefs.map((href: string) => {
      const src = items.find((i) => i.href === href);
      if (!src || src.adaptive || src.maxScore !== 1) return invalid();
      const xml = decoder.decode(src.bytes);
      const parsed = parseQtiXml(xml);
      if (!parsed.ok || !parsed.document) return invalid();
      const item = parsed.document.item,
        interaction = item.interactions[0],
        key = item.responseDeclarations[0].correctResponse;
      if (
        verifiedChoice(item, src.identifier).maximum !== 1 ||
        typeof key !== "string" ||
        interaction.responseIdentifier !== "RESPONSE"
      )
        return invalid();
      const images: Question["images"] = [];
      function visible(n: QtiContentNode): string {
        if (n.kind === "text") return n.text;
        if (n.kind !== "element" || /feedback|template|script|style|simple-choice/i.test(n.qtiName))
          return "";
        if (/^(qti-)?img$/.test(n.qtiName) && n.attributes.src)
          images.push({ src: n.attributes.src, alt: n.attributes.alt ?? "" });
        return n.children.map(visible).join(" ");
      }
      const prompt = item.body.map(visible).join(" ").trim();
      const choices = interaction.choices.map((c) => ({ id: c.identifier, label: c.text }));
      if (choices.some((c) => !c.label.trim())) invalid();
      return {
        id: src.id,
        key,
        prompt: [prompt, interaction.prompt].filter(Boolean).join(" "),
        choices,
        images,
      };
    });
    return { edition, credit, individual, feedback, explain, questions };
  } catch {
    return invalid();
  }
}
export async function readTeamPolicy(db: D1Database, version: string) {
  const row = await db
    .prepare(
      "SELECT json_extract(metadata_json,'$.teamActivity') policy FROM assessment_item_metadata WHERE assessment_version_id=? AND json_extract(metadata_json,'$.teamActivity') IS NOT NULL",
    )
    .bind(version)
    .first<{ policy: string }>();
  return row ? (JSON.parse(row.policy) as Policy) : null;
}

/** The existing LMS link represents one column. Never publish a provisional individual score. */
export async function releasedGrades(db: D1Database, id: string, version: string) {
  const policy = await readTeamPolicy(db, version);
  if (!policy) return null;
  const row = await db
    .prepare(
      "SELECT payload FROM team_activity_events WHERE assignment_id=? AND edition=? AND kind='release' ORDER BY id DESC LIMIT 1",
    )
    .bind(id, policy.edition)
    .first<{ payload: string }>();
  const grades: import("@harbor/attempt-protocol").TeamGrade[] = row
    ? JSON.parse(row.payload).report.grades
    : [];
  return new Map(grades.map((g) => [g.learner, g]));
}
export function returnScore(g?: import("@harbor/attempt-protocol").TeamGrade) {
  if (!g || g.status !== "Ready") return { score: null, maximum: null };
  return g.combined === null
    ? { score: g.privateScore, maximum: g.privateMax }
    : { score: g.combined, maximum: 100 };
}

export async function activeTeamChanges(db: D1Database, id: string) {
  return (
    await db
      .prepare(
        "SELECT item_id item,action,response_match_text choice FROM score_amendments WHERE assignment_id=? AND status='active' ORDER BY created_at DESC",
      )
      .bind(id)
      .all<Correction>()
  ).results;
}

// Individual results are live. Only show them when they match the approved team snapshot.
export async function releasedChanges(
  db: D1Database,
  id: string,
  edition: string,
): Promise<Correction[] | null> {
  const row = await db
    .prepare(
      "SELECT payload FROM team_activity_events WHERE assignment_id=? AND edition=? AND kind='release' ORDER BY id DESC LIMIT 1",
    )
    .bind(id, edition)
    .first<{ payload: string }>();
  if (!row) return null;
  const changes = await activeTeamChanges(db, id);
  return JSON.stringify(changes) === JSON.stringify(JSON.parse(row.payload).changes)
    ? changes
    : null;
}
