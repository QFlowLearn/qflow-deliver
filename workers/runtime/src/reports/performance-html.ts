import { reportContent, type PerformanceReport } from "@harbor/attempt-protocol";

function escape(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
export function performanceHtml(r: PerformanceReport) {
  const c = reportContent(r);
  const paragraphs = (values: (string | undefined | null)[]) =>
    values.map((v) => (v ? "<p>" + escape(v) + "</p>" : "")).join("");
  const metrics = c.metrics
    .map(([k, v]) => "<dt>" + escape(k) + "</dt><dd>" + escape(v) + "</dd>")
    .join("");
  const tables = [c.decisions, c.statistics]
    .map((section, index) => {
      const key = "table-" + index;
      const headers = section.headers.map((h) => '<th scope="col">' + escape(h) + "</th>").join("");
      const rows = section.rows
        .map(
          (row) =>
            "<tr>" +
            row
              .map((v, i) =>
                i ? "<td>" + escape(v) + "</td>" : '<th scope="row">' + escape(v) + "</th>",
              )
              .join("") +
            "</tr>",
        )
        .join("");
      return (
        '<div role="region" aria-labelledby="' +
        key +
        '" tabindex="0"><table><caption id="' +
        key +
        '">' +
        escape(section.title) +
        "</caption><thead><tr>" +
        headers +
        "</tr></thead><tbody>" +
        rows +
        "</tbody></table></div>"
      );
    })
    .join("");
  return (
    '<!doctype html><html lang="en-US"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    escape(r.title) +
    " · " +
    escape(c.edition) +
    "</title><style>body{margin:auto;max-width:68rem;padding:1.5rem;font:1rem/1.55 system-ui;color:#192b37;overflow-wrap:anywhere}h1{font-family:Georgia,serif}dt,caption{font-weight:bold}dd{margin:0 0 .6rem}div{overflow:auto}caption{text-align:left;font-size:1.2rem}table{border-collapse:collapse;text-align:left;width:100%;margin-block:1rem}th,td{padding:.6rem;border-bottom:1px solid #abc;vertical-align:top}tr{break-inside:avoid}@media print{div{overflow:visible}}</style></head><body><main><header>" +
    escape(c.label) +
    " · " +
    escape(c.edition) +
    "</header><h1>" +
    escape(r.title) +
    "</h1>" +
    paragraphs([r.pdfLimitation, c.approval, c.version]) +
    "<dl>" +
    metrics +
    "</dl>" +
    paragraphs([
      c.impact,
      c.warning,
      r.released ? "Decisions released with this edition." : "",
      r.summary,
      c.scope,
    ]) +
    (r.decisions.length ? tables : "<p>No items required a faculty decision.</p>") +
    "<h2>Method and scope</h2>" +
    paragraphs([...c.notes, r.distribution]) +
    "</main></body></html>"
  );
}
