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
 <p>${escape(comparison(rows))}</p><h2>Evidence sources</h2><ul>${rows.map((r) => "<li>" + escape(r.title + " · " + r.version + " · " + r.status + " · " + r.unmapped + " unmapped · " + r.incompatible + " incompatible" + (r.first ? " · " + r.first.slice(0, 10) + " to " + r.last?.slice(0, 10) : "") + (r.report ? " · " + r.report.id + " approved " + r.report.approvedAt.slice(0, 10) + (r.report.changed ? " (results changed)" : "") : "")) + "</li>").join("")}</ul>
 <h2>Method</h2>${evidenceDefinitions.map((d) => "<p>" + escape(d) + "</p>").join("")}</html>`,
  );
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
