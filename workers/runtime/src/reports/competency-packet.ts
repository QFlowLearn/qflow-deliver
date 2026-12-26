import JSZip from "jszip";
import {
  comparison,
  evidenceDefinitions,
  observed,
  type EvidenceSnapshot,
} from "@harbor/attempt-protocol";
import { buildCsv } from "./csv";

function escape(value: string | number | null | undefined) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
export async function competencyPacket(snapshot: EvidenceSnapshot, id: string) {
  const { standard: s, rows, filter: f } = snapshot;
  const zip = new JSZip();
  const columns = [
    "assignment_id",
    "assessment",
    "assessment_version",
    "status",
    "first_submission",
    "last_submission",
    "aligned_items",
    "unmapped_items",
    "incompatible_items",
    "learners",
    "observations",
    "earned",
    "possible",
    "percent",
    "excluded",
    "missing",
    "report_id",
    "edition",
    "approved_at",
    "changed_since_report",
    ...(rows.some((r) => r.followUp) ? ["follow_up"] : []),
  ];
  zip.file(
    "assessments.csv",
    buildCsv([
      columns,
      ...rows.map((r) => [
        r.assignmentId,
        r.title,
        r.version,
        r.status,
        r.first,
        r.last,
        r.aligned,
        r.unmapped,
        r.incompatible,
        r.counts?.learners,
        r.counts?.observations,
        r.counts?.earned,
        r.counts?.possible,
        observed(r.counts),
        r.counts?.excluded,
        r.counts?.missing,
        r.report?.id,
        r.report?.edition,
        r.report?.approvedAt,
        r.report?.changed,
        ...(rows.some((x) => x.followUp) ? [r.followUp] : []),
      ]),
    ]),
  );
  zip.file(
    "items.csv",
    buildCsv([
      [
        "assignment_id",
        "assessment_version",
        "item_number",
        "learners",
        "observations",
        "earned",
        "possible",
        "excluded",
        "missing",
        "original_earned",
        "original_possible",
        "scoring_revisions",
      ],
      ...rows.flatMap((r) =>
        r.items.map((i) => [
          r.assignmentId,
          r.version,
          i.number,
          i.learners,
          i.observations,
          i.earned,
          i.possible,
          i.excluded,
          i.missing,
          i.originalEarned,
          i.originalPossible,
          i.revisions.map((v) => [v.id, v.action, v.status, v.date].join(" ")).join("; "),
        ]),
      ),
    ]),
  );
  zip.file("definitions.txt", evidenceDefinitions.join("\n\n"));
  zip.file("evidence.json", JSON.stringify({ id, ...snapshot }, null, 2));
  const heading = s.id + (s.label && s.label !== s.id ? " · " + s.label : "");
  const scope = [
    snapshot.cohort,
    f.from + " to " + f.to + " UTC",
    f.policy + " submission",
    "Minimum group " + snapshot.minimum,
  ].join(" · ");
  const version = [s.provider ?? "Local standard", s.version ?? "Version unspecified", s.uri]
    .filter(Boolean)
    .join(" · ");
  zip.file(
    "summary.html",
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Competency evidence | ${escape(heading)}</title>
 <style>@page{size:landscape;margin:15mm}body{margin:3% auto;width:94%;max-width:68rem;font:11pt/1.45 system-ui;color:#19313c;border-top:3px solid #00675e;overflow-wrap:anywhere}h1,h2{font:normal 1.6em Georgia,serif}h1{font-size:2em}small,th{color:#00594f}table{width:100%;border-collapse:collapse;font-size:10pt}td,th{padding:7px;text-align:right;border-bottom:1px solid #c3cccc}th:first-child,td:first-child{text-align:left}tr,li{break-inside:avoid}h2{break-after:avoid}li{margin-bottom:.5em}</style>
 <p>Curriculum review · ${escape(id)} · ${escape(snapshot.generatedAt)}</p><h1>${escape(heading)}</h1><p>${escape(version)}</p><p>${escape(scope)}</p>
 <table><thead><tr>${["Assessment", "Learners", "Mapped", "Scored", "Earned", "Possible", "Observed", "Excluded", "Missing"].map((h) => "<th scope=col>" + h + "</th>").join("")}</tr></thead><tbody>
 ${rows
   .map((r) => {
     const c = r.counts;
     return (
       "<tr><th scope=row>" +
       escape(r.title) +
       "</th>" +
       [
         c?.learners,
         r.aligned,
         c?.observations,
         c?.earned,
         c?.possible,
         c?.possible ? observed(c)!.toFixed(2) + "%" : r.status,
         c?.excluded,
         c?.missing,
       ]
         .map((v) => "<td>" + escape(v ?? "—") + "</td>")
         .join("") +
       "</tr>"
     );
   })
   .join("")}</tbody></table>
 <p>${escape(comparison(rows))}</p><h2>Evidence sources</h2><ul>${rows.map((r) => "<li>" + escape(r.title + " · " + r.version + " · " + r.status + (r.followUp ? " · " + r.followUp : "") + " · " + r.unmapped + " unmapped · " + r.incompatible + " incompatible" + (r.first ? " · " + r.first.slice(0, 10) + " to " + r.last?.slice(0, 10) : "") + (r.report ? " · " + r.report.id + " approved " + r.report.approvedAt.slice(0, 10) + (r.report.changed ? " (results changed)" : "") : "")) + "</li>").join("")}</ul>
 <h2>Method</h2>${evidenceDefinitions.map((d) => "<p>" + escape(d) + "</p>").join("")}</html>`,
  );
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

import {
  annualSubject,
  annualTables,
  annualNotes,
  type AnnualPacket,
} from "@harbor/attempt-protocol";
import { LaunchRequestError } from "../launch/create-preview-attempt";
export async function annualPacket(r: AnnualPacket) {
  const zip = new JSZip();
  const tables = annualTables(r);
  const notes = annualNotes(r);
  const summary = [
    r.program,
    r.date,
    r.id,
    annualSubject(r),
    r.trend,
    "Target " + r.filter.target + "%",
  ];
  zip.file(
    "attainment.csv",
    buildCsv([
      [
        "period",
        "level",
        "name",
        "enrolled",
        "assessed",
        "sufficient",
        "met",
        "missing",
        "attainment_percent",
        "status",
      ],
      ...r.years.flatMap((y) =>
        y.rows.map((a) => [
          y.period,
          a.level,
          a.name,
          a.counts?.enrolled,
          a.counts?.assessed,
          a.counts?.sufficient,
          a.counts?.met,
          a.counts?.missing,
          a.counts?.percent,
          a.status,
        ]),
      ),
    ]),
  );
  zip.file(
    "sources.csv",
    buildCsv([
      [
        "period",
        "course",
        "assignment",
        "title",
        "version",
        "scheduled",
        "makeup",
        "mapped",
        "unmapped",
        "other_edition",
        "source_revision",
      ],
      ...r.years.flatMap((y) =>
        y.sources.map((s) => [
          y.period,
          s.course,
          s.assignment,
          s.title,
          s.version,
          s.expected,
          s.makeup,
          s.mapped,
          s.unmapped,
          s.otherEdition,
          s.revision,
        ]),
      ),
    ]),
  );
  zip.file(
    "review.csv",
    buildCsv([
      ["section", "record"],
      ...summary.map((v) => ["Review", v]),
      ...notes.flatMap((n) => n.lines.map((v) => [n.title, v])),
    ]),
  );
  let warning = "";
  try {
    const { renderAnnual } = await import("./performance-pdf");
    zip.file("review.pdf", await renderAnnual(r));
  } catch (error) {
    if (!(error instanceof LaunchRequestError) || error.status !== 400) throw error;
    warning = "PDF omitted. " + error.message + " Print review.html for a paper copy.";
    zip.file("receipt.txt", warning);
  }
  zip.file(
    "review.html",
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>Annual review · ${escape(r.program)}</title>
 <style>body{max-width:72rem;margin:auto;padding:2rem;color:#192b37;font:1rem/1.5 system-ui;overflow-wrap:anywhere}h1,h2{font-family:Georgia,serif;break-after:avoid}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:.9em}th,td{text-align:left;padding:.4em;border-bottom:1px solid #999}th:first-child,th:last-child{width:21%}tr{break-inside:avoid}thead{display:table-header-group}@media print{body{color:black;font-size:10pt;padding:0}}</style>
 <main><h1>${escape(r.program)} · Annual review</h1>${summary
   .slice(1)
   .map((v) => "<p>" + escape(v) + "</p>")
   .join("")}${warning ? "<p>" + escape(warning) + "</p>" : ""}
 ${tables
   .map(
     (t) =>
       "<h2>" +
       escape(t.title) +
       "</h2><table><thead><tr>" +
       t.headers.map((h) => '<th scope="col">' + escape(h) + "</th>").join("") +
       "</tr></thead><tbody>" +
       t.rows
         .map(
           (row) =>
             '<tr><th scope="row">' +
             escape(row[0]) +
             "</th>" +
             row
               .slice(1)
               .map((v) => "<td>" + escape(v) + "</td>")
               .join("") +
             "</tr>",
         )
         .join("") +
       "</tbody></table>",
   )
   .join("")}
 ${notes.map((n) => "<h2>" + escape(n.title) + "</h2>" + n.lines.map((v) => "<p>" + escape(v) + "</p>").join("")).join("")}</main></html>`,
  );
  return {
    bytes: await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }),
    warning,
  };
}
