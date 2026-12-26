import { LaunchRequestError } from "../launch/create-preview-attempt";
import JSZip from "jszip";
import type { ProgramSource, RegisterRow, ReviewCycle } from "@harbor/attempt-protocol";
import { buildCsv } from "../reports/csv";
import { reject } from "../institution/catalog";
type Dependency = { source?: string; expires?: string };
function escape(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
function html(title: string, body: string) {
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    escape(title) +
    "</title><style>body{max-width:68rem;margin:3rem auto;padding:1rem;font:1rem/1.6 system-ui;color:#192b37;overflow-wrap:anywhere}section{border-top:1px solid #abb;padding-block:1rem}a{color:#00675e}</style></head><body><main><h1>" +
    escape(title) +
    "</h1>" +
    body +
    "</main></body></html>"
  );
}
export async function publishIndex(
  db: D1Database,
  cycle: ReviewCycle,
  rows: RegisterRow[],
  actor: string,
  now: string,
) {
  const zip = new JSZip(),
    id = crypto.randomUUID(),
    title = cycle.name + " · " + cycle.edition;
  const dependencies: Dependency[] = [],
    index: string[][] = [],
    receipt = [["Requirement", "Evidence", "Disposition"]];
  let body = "<p>" + escape(cycle.from + " to " + cycle.to + " · Published " + now) + "</p>";
  for (const row of rows) {
    const { code, wording } = row.requirement;
    const status = row.gaps.join(", ") + " · " + row.next;
    const actions = row.history
      .filter((h) =>
        ["Finding", "Submit action", "Return action", "Implemented", "Close", "Monitor"].includes(
          h.action,
        ),
      )
      .map(
        (e) =>
          e.at.slice(0, 10) +
          " · " +
          e.action +
          (e.due ? " · Due " + e.due : "") +
          (e.publicSummary ? " · " + e.publicSummary : ""),
      );
    const decisions = actions.join("; ") || "No decision recorded";
    const files: string[] = [];
    for (const link of row.links) {
      const { entry, source } = link;
      const label = entry.kind + " · " + entry.checkpoint;
      if (entry.access !== "External" || link.status !== "Sufficient") {
        receipt.push([
          code,
          label,
          entry.access !== "External" ? "Withheld · Committee only" : link.status,
        ]);
        continue;
      }
      dependencies.push({ source: entry.source, expires: entry.expires });
      const file = "evidence/" + entry.id + ".html";
      const content = [
        source?.id ?? entry.reference!,
        source?.summary ?? "Institutional reference",
        source ? "Source date " + source.date : "Valid through " + entry.expires,
        entry.edition!,
        entry.checkpoint!,
      ];
      zip.file(
        file,
        html(
          code + " · " + label,
          content
            .map((v, i) =>
              i === 0 && entry.reference && /^https:/i.test(v)
                ? '<p><a rel="noreferrer" href="' + escape(v) + '">' + escape(v) + "</a></p>"
                : "<p>" + escape(v) + "</p>",
            )
            .join("") + '<a href="../index.html">Evidence index</a>',
        ),
      );
      receipt.push([code, label, file]);
      files.push(file);
    }
    for (const missing of row.missing)
      receipt.push([code, missing, "No sufficient current evidence"]);
    const items = files.join(", ") || "No evidence released";
    index.push([code, wording, status, decisions, items]);
    body +=
      "<section><h2>" +
      escape(code + " · " + wording) +
      "</h2><p>" +
      escape(status) +
      "</p><p>" +
      escape(decisions) +
      "</p>" +
      (files.length
        ? "<ul>" + files.map((f) => '<li><a href="' + f + '">' + f + "</a></li>").join("") + "</ul>"
        : "<p>No evidence released</p>") +
      "</section>";
  }
  zip.file("index.html", html(title, body));
  zip.file(
    "index.csv",
    buildCsv([["Code", "Requirement", "Coverage", "Actions and decisions", "Evidence"], ...index]),
  );

  const { renderAccreditation } = await import("../reports/performance-pdf");
  try {
    zip.file("index.pdf", await renderAccreditation(title, now.slice(0, 10), index));
  } catch (e) {
    if (!(e instanceof LaunchRequestError) || e.status !== 400) throw e;
    const message =
      "PDF omitted because the fonts cannot reproduce all text. Use index.html for the complete index.";
    receipt.push(["", "index.pdf", message]);
    zip.file("index.html", html(title, "<p>" + message + "</p>" + body));
  }
  zip.file("receipt.csv", buildCsv(receipt));
  const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  await db
    .prepare("INSERT INTO accreditation_editions VALUES(?,?,?,?,?,?)")
    .bind(id, cycle.id, now, actor, JSON.stringify(dependencies), bytes)
    .run();
}
export async function downloadIndex(
  db: D1Database,
  cycle: string,
  id: string,
  catalog: ProgramSource[],
  today: string,
) {
  const archive = await db
    .prepare("SELECT dependencies,bundle FROM accreditation_editions WHERE cycle=? AND id=?")
    .bind(cycle, id)
    .first<{ dependencies: string; bundle: number[] }>();
  if (!archive) reject("Edition unavailable.", 404);
  const sources = new Map(catalog.map((s) => [s.id, s]));
  for (const d of JSON.parse(archive.dependencies) as Dependency[]) {
    if (
      (d.expires && d.expires < today) ||
      (d.source && (!sources.has(d.source) || sources.get(d.source)?.issue))
    )
      reject("Evidence is now restricted. Request a new redacted edition.", 403);
  }
  return new Response(new Uint8Array(archive.bundle), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="accreditation-' + id + '.zip"',
      "Cache-Control": "private, no-store",
    },
  });
}
