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
  const { maximum, originalKey, choices } = verifiedChoice(item, spec.identifier);
  let omitted = 0;
  for (const row of rows.results) {
    if (
      row.assessment_version_id !== first.version ||
      row.summary_source !== "authoritative-qti-snapshot" ||
      row.possible !== maximum
    )
      return unsupported(
        "All attempts must have authoritative scores with the verified maximum from this exam version.",
      );
    const selected = selectedChoice(row);
    if (row.original !== (selected === originalKey ? maximum : 0))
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

export function verifiedChoice(
  item: import("@longsightgroup/qti3-core").QtiAssessmentItem,
  identifier: string,
) {
  const interaction = item.interactions[0];
  const declaration = item.responseDeclarations[0];
  if (
    item.identifier !== identifier ||
    item.templateProcessing ||
    item.interactions.length !== 1 ||
    interaction.type !== "choice" ||
    interaction.responseIdentifier !== "RESPONSE" ||
    item.responseDeclarations.length !== 1 ||
    declaration.identifier !== "RESPONSE" ||
    declaration.cardinality !== "single" ||
    declaration.baseType !== "identifier" ||
    typeof declaration.correctResponse !== "string"
  )
    return unsupported(
      "Only single-choice questions with standard match-correct scoring are supported.",
    );
  // Author emits an explicit match-correct branch when a question has a weight.
  // Verify both branches and MAXSCORE before permitting any score change.
  const processing = item.responseProcessing;
  let maximum = 1;
  if (!processing?.template?.endsWith("/match_correct")) {
    const rules = processing?.rules;
    const rule = rules?.[0];
    if (processing?.template || rules?.length !== 1 || rule?.type !== "responseCondition")
      return unsupported("Cannot verify binary choice scoring.");
    const { ifExpression, thenRules, elseIfs, elseRules } = rule.condition;
    const yes = thenRules[0],
      no = elseRules?.[0];
    const declared = Number(
      item.outcomeDeclarations.find((o) => o.identifier === "MAXSCORE")?.defaultValue,
    );
    if (
      ifExpression?.type !== "matchCorrect" ||
      ifExpression.identifier !== "RESPONSE" ||
      ifExpression.correctIdentifier !== "RESPONSE" ||
      thenRules.length !== 1 ||
      elseIfs.length ||
      elseRules?.length !== 1 ||
      yes?.type !== "setOutcomeValue" ||
      yes.identifier !== "SCORE" ||
      yes.expression.type !== "baseValue" ||
      yes.expression.value !== declared ||
      no?.type !== "setOutcomeValue" ||
      no.identifier !== "SCORE" ||
      no.expression.type !== "baseValue" ||
      no.expression.value !== 0 ||
      !Number.isFinite(declared) ||
      declared <= 0
    )
      return unsupported("Cannot verify binary choice scoring.");
    maximum = declared;
  }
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
  return { maximum, originalKey, choices };
}
