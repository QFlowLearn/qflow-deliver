import { resolvePackageAssetReference, type DeliveryManifest } from "@harbor/content-model";
import { parseQtiXml } from "@longsightgroup/qti3-core";
import { LaunchRequestError } from "../../../launch/create-preview-attempt";
import type { InstructorContext } from "../context";
export async function reviewFigure(c: InstructorContext, assignment: string, id: string) {
  const db = c.env.HARBOR_DB;
  const pinned = await db
    .prepare(
      "SELECT v.id,v.manifest_object_key manifest FROM assignments a JOIN assessment_versions v ON a.assessment_version_id=v.id WHERE a.id=?",
    )
    .bind(assignment)
    .first<{ id: string; manifest: string }>();
  function missing(): never {
    throw new LaunchRequestError(404, "Delivered figure unavailable.");
  }
  if (!pinned) return missing();
  const bucket = c.env.CONTENT_BUCKET;
  const manifest = await (await bucket.get(pinned.manifest))?.json<DeliveryManifest>();
  const item = manifest?.items[id];
  if (!manifest || !item?.objectKey) return missing();
  const source = await bucket.get(item.objectKey);
  if (!source) return missing();
  const parsed = parseQtiXml(await source.text());
  const q = parsed.document?.item.interactions[0];
  if (!q?.object?.data || !["selectPoint", "hotspot", "graphicGapMatch"].includes(q.type))
    return missing();
  const path = resolvePackageAssetReference(item.href, q.object.data);
  const asset =
    path.ok &&
    Object.values(manifest.assets).find(
      (a) => a.href === path.href && item.assetIds.includes(a.id),
    );
  if (!asset || !/^image\/(png|jpeg|webp|gif)$/.test(asset.mediaType)) return missing();
  if (c.req.query("asset")) {
    if (c.req.query("asset") !== asset.id) return missing();
    const object = await bucket.get(asset.objectKey);
    if (!object) return missing();
    return new Response(object.body, {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": asset.mediaType,
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  const rows = await db
    .prepare(
      `SELECT i.response_variables_json vars FROM attempt_result_items i JOIN attempt_results r ON r.id=i.attempt_result_id WHERE r.assignment_id=? AND r.assessment_version_id=? AND r.status IN ('complete','rescored') AND i.item_id=? AND i.answered=1 ORDER BY r.id`,
    )
    .bind(assignment, pinned.id, id)
    .all<{ vars: string }>();
  const answers = rows.results.map((r) => {
    const variables: { identifier: string; value: unknown }[] = JSON.parse(r.vars);
    const value = variables.find((v) => v.identifier === q.responseIdentifier)?.value;
    return (Array.isArray(value) ? value : [value]).filter((v) => typeof v === "string");
  });
  return c.json({
    asset: asset.id,
    version: pinned.id,
    href: asset.href,
    width: Number(q.object.width),
    height: Number(q.object.height),
    points: q.type === "selectPoint",
    choices: q.choices.map((choice) => ({
      id: choice.identifier,
      label: choice.text,
      shape: choice.attributes.shape,
      coords: choice.attributes.coords,
    })),
    answers,
  });
}
