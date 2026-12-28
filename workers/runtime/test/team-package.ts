import JSZip from "jszip";
import xml0 from "../../../tests/fixtures/qti/author-teams/assessment.xml?raw";
import xml1 from "../../../tests/fixtures/qti/author-teams/imsmanifest.xml?raw";
import xml2 from "../../../tests/fixtures/qti/author-teams/items/item-0faa4f91-011e-45b9-85ab-3ea621b8c218-r1.xml?raw";
import xml3 from "../../../tests/fixtures/qti/author-teams/items/item-4bd1212c-46f1-41ab-a374-17674efd80a1-r1.xml?raw";
import xml4 from "../../../tests/fixtures/qti/author-teams/items/item-4c6768cf-a1e6-4928-8c4b-ae887598d307-r1.xml?raw";
import xml5 from "../../../tests/fixtures/qti/author-teams/items/item-6c4b6ff1-d9f9-44bb-8695-ea14170a5ec8-r1.xml?raw";
import xml6 from "../../../tests/fixtures/qti/author-teams/items/item-76c31244-79fc-488f-8631-1404260e41e6-r1.xml?raw";
import xml7 from "../../../tests/fixtures/qti/author-teams/items/item-7f6ff416-922c-437c-a0ff-acda18c90afd-r1.xml?raw";
import xml8 from "../../../tests/fixtures/qti/author-teams/items/item-7ffca003-b7ec-4a59-af55-a17fa40393ce-r1.xml?raw";
import xml9 from "../../../tests/fixtures/qti/author-teams/items/item-854f026a-f283-41ae-85d3-63a29a33d61d-r1.xml?raw";
import xml10 from "../../../tests/fixtures/qti/author-teams/items/item-9981310e-6f4c-4e93-a3aa-c90961445710-r1.xml?raw";
import xml11 from "../../../tests/fixtures/qti/author-teams/items/item-c58d02fd-00ff-4fa8-b52c-a4d67323b338-r1.xml?raw";
export function teamPackage() {
  const zip = new JSZip();
  zip.file("assessment.xml", xml0);
  zip.file("imsmanifest.xml", xml1);
  zip.file("items/item-0faa4f91-011e-45b9-85ab-3ea621b8c218-r1.xml", xml2);
  zip.file("items/item-4bd1212c-46f1-41ab-a374-17674efd80a1-r1.xml", xml3);
  zip.file("items/item-4c6768cf-a1e6-4928-8c4b-ae887598d307-r1.xml", xml4);
  zip.file("items/item-6c4b6ff1-d9f9-44bb-8695-ea14170a5ec8-r1.xml", xml5);
  zip.file("items/item-76c31244-79fc-488f-8631-1404260e41e6-r1.xml", xml6);
  zip.file("items/item-7f6ff416-922c-437c-a0ff-acda18c90afd-r1.xml", xml7);
  zip.file("items/item-7ffca003-b7ec-4a59-af55-a17fa40393ce-r1.xml", xml8);
  zip.file("items/item-854f026a-f283-41ae-85d3-63a29a33d61d-r1.xml", xml9);
  zip.file("items/item-9981310e-6f4c-4e93-a3aa-c90961445710-r1.xml", xml10);
  zip.file("items/item-c58d02fd-00ff-4fa8-b52c-a4d67323b338-r1.xml", xml11);
  return zip.generateAsync({ type: "arraybuffer" });
}
