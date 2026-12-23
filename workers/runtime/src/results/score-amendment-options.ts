import type { ScoreAmendmentOptions } from "@harbor/attempt-protocol";
import { parseQtiXml } from "@longsightgroup/qti3-core";
import { LaunchRequestError } from "../launch/create-preview-attempt";
import type { DeliveryManifest } from "@harbor/content-model";

function unsupported(message: string): never {
  throw new LaunchRequestError(409, message);
}

// This is the server-scored snapshot. Display summaries can contain shuffled labels or translated text.
export function selectedChoice(item: {
  answered: number;
  response_variables_json: string;
}): string | null {
  let values: unknown;
  try {
    values = JSON.parse(item.response_variables_json);
  } catch {
    return unsupported("Invalid response evidence.");
  }
  if (!Array.isArray(values)) return unsupported("Missing response evidence.");
  const responses = values.filter(
    (v) => v?.identifier !== "numAttempts" && v?.identifier !== "duration",
  );
  const [entry] = responses;
  if (
    !item.answered &&
    (!responses.length ||
      (responses.length === 1 && entry?.identifier === "RESPONSE" && entry.value == null))
  )
    return null;
  if (
    !item.answered ||
    responses.length !== 1 ||
    entry?.identifier !== "RESPONSE" ||
    typeof entry.value !== "string" ||
    !entry.value
  )
    return unsupported("A scored attempt lacks a single recorded choice.");
  return entry.value;
}

export async function readScoreAmendmentOptions(
  db: D1Database,
  bucket: R2Bucket,
  assignmentId: string,
  itemId: string,
): Promise<ScoreAmendmentOptions> {
  const rows = await db
    .prepare(`SELECT v.manifest_object_key, r.summary_source, r.assessment_version_id, a.assessment_version_id AS version,
     i.answered, i.response_variables_json, COALESCE(i.base_score,i.score) AS original, COALESCE(i.base_max_score,i.max_score) AS possible
     FROM attempt_results r JOIN assignments a ON a.id=r.assignment_id
     JOIN assessment_versions v ON v.id=a.assessment_version_id
     JOIN attempt_result_items i ON i.attempt_result_id=r.id
     WHERE r.assignment_id=? AND i.item_id=? AND r.status IN ('complete','rescored')`)
    .bind(assignmentId, itemId)
    .all<{
      manifest_object_key: string;
      summary_source: string;
      assessment_version_id: string;
      version: string;
      answered: number;
      response_variables_json: string;
      original: number | null;
      possible: number | null;
    }>();
  const first = rows.results[0];
  if (!first) return unsupported("No scored attempts contain this question.");
  const pinned = await bucket.get(first.manifest_object_key);
  if (!pinned) return unsupported("Cannot find the delivered exam.");
  const manifest = await pinned.json<DeliveryManifest>();
  const spec = Object.values(manifest.items).find((entry) => entry.id === itemId);
  if (!spec || manifest.testSequence || manifest.assessmentVersionId !== first.version)
    return unsupported("Scoring corrections require a fixed exam version.");
  const source = await bucket.get(spec.objectKey);
  if (!source) return unsupported("The delivered question is unavailable.");
  const parsed = parseQtiXml(await source.text());
  if (!parsed.ok || !parsed.document) return unsupported("Cannot verify the delivered question.");
  const item = parsed.document.item;
  const interaction = item.interactions[0];
  const declaration = item.responseDeclarations[0];
  if (
    item.identifier !== spec.identifier ||
    item.templateProcessing ||
    item.interactions.length !== 1 ||
    interaction.type !== "choice" ||
    interaction.responseIdentifier !== "RESPONSE" ||
    item.responseDeclarations.length !== 1 ||
    declaration.identifier !== "RESPONSE" ||
    declaration.cardinality !== "single" ||
    declaration.baseType !== "identifier" ||
    typeof declaration.correctResponse !== "string" ||
    !item.responseProcessing?.template?.endsWith("/match_correct")
  )
    return unsupported(
      "Only single-choice questions with standard match-correct scoring are supported.",
    );
  const originalKey = declaration.correctResponse;
  const choices = interaction.choices.map((choice) => ({
    id: choice.identifier,
    label: choice.text,
    count: 0,
  }));
  if (
    !choices.some((c) => c.id === originalKey) ||
    new Set(choices.map((c) => c.id)).size !== choices.length
  )
    return unsupported("Cannot verify the original answer key.");
  let omitted = 0;
  for (const row of rows.results) {
    if (
      row.assessment_version_id !== first.version ||
      row.summary_source !== "authoritative-qti-snapshot" ||
      row.possible !== 1
    )
      return unsupported(
        "All attempts must have authoritative one-point scores from this exam version.",
      );
    const selected = selectedChoice(row);
    if (row.original !== Number(selected === originalKey))
      return unsupported("Original scores disagree with the delivered key.");
    if (selected === null) {
      omitted++;
      continue;
    }
    const choice = choices.find((c) => c.id === selected);
    if (!choice) return unsupported("A recorded choice is missing from the delivered question.");
    choice.count++;
  }
  const grades = await db
    .prepare(
      `SELECT d.status, COUNT(*) AS count FROM lti_outcome_deliveries d JOIN attempt_results r ON r.id=d.attempt_result_id WHERE r.assignment_id=? GROUP BY d.status`,
    )
    .bind(assignmentId)
    .all<{ status: string; count: number }>();
  return { versionId: first.version, originalKey, choices, omitted, gradeReturns: grades.results };
}
