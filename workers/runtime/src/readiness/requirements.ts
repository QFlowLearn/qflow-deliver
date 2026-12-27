import { toolSections, toolSummary } from "@harbor/attempt-protocol";
import type {
  AssignmentPolicySnapshot,
  EffectiveAccommodationSnapshot,
  DeviceRequirements,
} from "@harbor/attempt-protocol";
import type { DeliveryManifest } from "@harbor/content-model";
import { sha256Hex } from "../publish/digest";
import { LaunchRequestError } from "../launch/create-preview-attempt";

export async function contentRequirements(db: D1Database, bucket: R2Bucket, version: string) {
  const key = await db
    .prepare("SELECT manifest_object_key FROM assessment_versions WHERE id=?")
    .bind(version)
    .first<string>("manifest_object_key");
  const object = key && (await bucket.get(key));
  if (!object) throw new LaunchRequestError(409, "Published configuration unavailable");
  const manifest = await object.json<DeliveryManifest>();
  // Use candidate asset descriptors only. No question bytes, asset URLs, keys or labels leave this boundary.
  const refs = new Set(Object.values(manifest.items).flatMap((i) => i.assetIds));
  const media = [
    ...new Set(
      Object.values(manifest.assets)
        .filter((a) => refs.has(a.id))
        .map((a) => a.mediaType.toLowerCase()),
    ),
  ].sort();
  const rows = await db
    .prepare(
      `SELECT item_type, json_extract(metadata_json,'$.interactionNames') AS types FROM assessment_item_metadata WHERE assessment_version_id=?`,
    )
    .bind(version)
    .all<{ item_type: string | null; types: string | null }>();
  const names = rows.results
    .flatMap((r) => (r.types ? (JSON.parse(r.types) as string[]) : [r.item_type ?? ""]))
    .join(" ");
  const inputs = ["Selection"];
  if (/text-entry|extended-text|inline-text/i.test(names)) inputs.push("Typing");
  if (/graphic|hotspot|position-object|drawing|select-point/i.test(names))
    inputs.push("Point selection");
  if (/order|match|associate|gap-match/i.test(names)) inputs.push("Move and match");
  if (/upload/i.test(names)) inputs.push("File selection");
  return {
    inputs,
    audio: media.filter((t) => t.startsWith("audio/")),
    video: media.filter((t) => t.startsWith("video/")),
    exhibit: !!manifest.questionGroups?.length || media.some((t) => t.startsWith("image/")),
  };
}

export async function configuration(
  content: Awaited<ReturnType<typeof contentRequirements>>,
  policy: AssignmentPolicySnapshot,
  snapshot: EffectiveAccommodationSnapshot,
  proctor?: import("@harbor/attempt-protocol").StudentSitting["proctor"],
) {
  const a = snapshot.accommodations;
  const supports: string[] = [];
  if (!policy.toolkit) supports.push("Exam · " + toolSummary(toolSections()[0]!));
  if (policy.toolkit)
    for (const [i, t] of toolSections(policy.toolkit).entries())
      supports.push(
        (i ? "Section " + policy.toolkit.sections[i - 1]!.id : "Exam") + " · " + toolSummary(t),
      );
  supports.push(
    policy.navigationMode === "linear"
      ? "No return after moving on"
      : "Navigation within unlocked questions",
  );
  const display = a.rendererPnp;
  if (display.textAppearance?.colorStyle) supports.push("Color theme");
  if (display.glossaryOnScreen) supports.push("Glossary");
  if (display.keywordTranslationLanguage) supports.push("Keyword translation");
  if (display.layoutSingleColumn) supports.push("Single column");
  const tools = snapshot.shellTools;
  if (tools.lineReader) supports.push("Line reader");
  if (tools.textToSpeech) supports.push("Text to speech");
  if (tools.answerMasking) supports.push("Answer masking");
  if (tools.notepad) supports.push("Notepad · All sections");
  if (tools.calculator && tools.calculator !== "none")
    supports.push(
      tools.calculator === "basic"
        ? "Basic calculator · All sections"
        : "Scientific calculator · Arrange an alternative",
    );
  if (tools.captions) supports.push("Captions");
  if (tools.transcripts) supports.push("Transcripts");
  if (a.sessionControl.allow_comment) supports.push("Comments");
  if (a.additionalTestingTime && a.additionalTestingTime.mode !== "none")
    supports.push("Testing time adjustment");
  const requirements: DeviceRequirements = {
    ...content,
    ...(tools.calculator === "scientific"
      ? {
          toolBlocker:
            "Scientific calculator unavailable. Ask exam staff to arrange an approved alternative.",
        }
      : {}),
    ...(proctor
      ? {
          proctor: {
            notice: proctor.notice,
            retention: proctor.retention,
            support: proctor.support,
            alternative: proctor.alternative,
          },
        }
      : {}),
    secure: policy.secureBrowserRequired,
    generated: !!policy.safeExamBrowser?.generatedConfig?.enabled,
    supports,
  };
  const digest = await sha256Hex(
    new TextEncoder().encode(
      JSON.stringify([
        1,
        policy.toolkit,
        requirements,
        a,
        policy.safeExamBrowser,
        policy.secureBrowserProviderHint,
        policy.standaloneAllowed,
        policy.iframeAllowed,
        policy.allowedEmbedOrigins,
        policy.proctoringProvider,
        ...(proctor ? [proctor.binding] : []),
      ]),
    ),
  );
  return { requirements, digest };
}
