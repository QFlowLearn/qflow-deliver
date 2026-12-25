import JSZip from "jszip";
import type { DeviceRequirements } from "@harbor/attempt-protocol";
import { publishQtiPackage } from "../publish/qti-package-publisher";
import {
  CloudflareQtiPublicationRepository,
  CloudflareQtiPublicationObjectStore,
} from "../publish/qti-publication-store";
import type { Env } from "../env";

// The builder accepts capability flags only. Never copy a source item, file,
// scoring expression or identifier into the practice package.
export async function practicePackage(exhibit: boolean, typing: boolean) {
  const zip = new JSZip();
  const item = (id: string, body: string) =>
    `<qti-assessment-item xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0" identifier="${id}" title="Device check" adaptive="false" time-dependent="false"><qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="${body.includes("qti-text-entry") ? "string" : "identifier"}"/><qti-item-body>${body}</qti-item-body></qti-assessment-item>`;
  const choice =
    '<qti-choice-interaction response-identifier="RESPONSE" max-choices="1"><qti-simple-choice identifier="A">Circle</qti-simple-choice><qti-simple-choice identifier="B">Square</qti-simple-choice></qti-choice-interaction>';
  const graphic =
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80"><circle cx="50" cy="40" r="28" fill="#177968"/><rect x="115" y="12" width="56" height="56" fill="#305992"/></svg>';
  if (exhibit) zip.file("shapes.svg", graphic);
  zip.file(
    "practice.xml",
    item(
      "practice",
      "<p>Choose a shape, then continue to review your answer.</p>" +
        (exhibit ? '<img src="shapes.svg" alt="Circle and square"/>' : "") +
        choice,
    ),
  );
  zip.file(
    "review.xml",
    item(
      "review",
      "<p>Return to the first question to review your choice. Then come back here and submit practice.</p>" +
        (typing
          ? '<p>Type the shape you chose. <qti-text-entry-interaction response-identifier="RESPONSE" expected-length="12"/></p>'
          : '<qti-choice-interaction response-identifier="RESPONSE" max-choices="1"><qti-simple-choice identifier="Y">I reviewed my answer</qti-simple-choice></qti-choice-interaction>'),
    ),
  );
  zip.file(
    "imsmanifest.xml",
    `<manifest identifier="device" xmlns="http://www.imsglobal.org/xsd/qti/qtiv3p0/imscp_v1p1"><metadata><schema>QTI Package</schema><schemaversion>3.0.0</schemaversion></metadata><organizations><organization identifier="practice-set"><title>Device check · Ungraded practice</title><item identifier="one" identifierref="first"/><item identifier="two" identifierref="last"/></organization></organizations><resources><resource identifier="first" type="imsqti_item_xmlv3p0" href="practice.xml"><file href="practice.xml"/>${exhibit ? '<file href="shapes.svg"/>' : ""}</resource><resource identifier="last" type="imsqti_item_xmlv3p0" href="review.xml"><file href="review.xml"/></resource></resources></manifest>`,
  );
  return zip.generateAsync({ type: "uint8array" });
}
export async function practiceVersion(
  env: Env,
  tenantId: string,
  requirements: DeviceRequirements,
) {
  const typing = requirements.inputs.includes("Typing");
  const kind = "v2-" + Number(requirements.exhibit) + Number(typing);
  const db = env.HARBOR_DB;
  const version = await db
    .prepare("SELECT version_id FROM readiness_fixtures WHERE tenant_id=? AND kind=?")
    .bind(tenantId, kind)
    .first<string>("version_id");
  if (version) return version;
  const result = await publishQtiPackage(
    {
      tenantId,
      assessmentSlug: "device-check-" + crypto.randomUUID(),
      packageName: "practice.zip",
      packageBytes: await practicePackage(requirements.exhibit, typing),
    },
    {
      repository: new CloudflareQtiPublicationRepository(db),
      objectStore: new CloudflareQtiPublicationObjectStore(env.CONTENT_BUCKET),
      now: () => new Date(),
      generateId: (prefix) => "practice_" + prefix + "_" + crypto.randomUUID().replaceAll("-", ""),
    },
  );
  await db
    .prepare("INSERT INTO readiness_fixtures(tenant_id,kind,version_id) VALUES(?,?,?)")
    .bind(tenantId, kind, result.assessmentVersionId)
    .run();
  return result.assessmentVersionId;
}
