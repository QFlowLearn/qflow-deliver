import { readFileSync } from "node:fs";
import path from "node:path";

import JSZip from "jszip";

const fixtureRoot = path.resolve(process.cwd(), "tests/fixtures/qti/basic-assessment");

export async function createReconnectPackage(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("imsmanifest.xml", readFileSync(path.join(fixtureRoot, "imsmanifest.xml"), "utf8"));
  zip.file(
    "items/item-1.xml",
    readFileSync(path.join(fixtureRoot, "items/item-1.xml"), "utf8").replace(
      "<qti-item-body>",
      '<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier"/><qti-item-body>',
    ),
  );
  zip.file(
    "assets/stimulus.svg",
    readFileSync(path.join(fixtureRoot, "assets/stimulus.svg"), "utf8"),
  );

  return zip.generateAsync({ type: "nodebuffer" });
}
