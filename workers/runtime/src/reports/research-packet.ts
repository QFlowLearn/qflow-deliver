import JSZip from "jszip";
import {
  researchMethods,
  researchRate,
  researchVersion,
  type ResearchReport,
} from "@harbor/attempt-protocol";
import { buildCsv, type CsvCell } from "./csv";

const html = (v: CsvCell) =>
  String(v ?? "—")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const dictionary = {
  version: researchVersion,
  periods:
    "One selected population per period ID, a 1-based index within this edition. Dates inclusive by scheduled expected date. Join all tables by period. Stable program, cohort and exclusion section IDs. Empty cohort means full program.",
  attainment:
    "One program, course group or assessment row per period and row number. enrolled counts members, assessed has scored evidence, eligible meets the item minimum, missing = enrolled − eligible, met meets the point threshold. Divide met by eligible and eligible by enrolled. Round only the final percentage to one decimal.",
  sources:
    "Each (period, assignment) identifies one published source. Version is the delivered assessment revision. Fingerprint covers mappings and result inputs or is suppressed.",
  history:
    "One (period, assignment, placement, exposure) per delivered item group. Join sources on period and assignment. Question is the QTI identifier or version-local fallback. Compare versions separately. Mapping, frequencies and dated correction actions are JSON arrays. No frequencies for small or incomplete choice distributions.",
  activity:
    "One aggregate per disclosable period. Counts are whole units. Hours and item coefficients retain machine precision. Times in the manifest are UTC.",
  missing:
    "Empty numeric fields mean withheld or unavailable. Empty history can indicate no comparable records or suppression. Zero is observed. CSV text that could be interpreted as a formula has a leading apostrophe.",
  methods: researchMethods,
  example:
    "SELECT p.program,p.start,a.met,a.eligible,a.enrolled,ROUND(100.0*a.met/NULLIF(a.eligible,0),1) AS attainment_pct,ROUND(100.0*a.eligible/NULLIF(a.enrolled,0),1) AS coverage_pct FROM periods p JOIN attainment a USING(period) WHERE a.level='Program' ORDER BY p.period",
};
export async function packet(data: ResearchReport, id: string, title: string, cutoff: string) {
  const zip = new JSZip(),
    files: { name: string; rows: number; sha256: string }[] = [];
  async function put(name: string, value: string, rows = 1) {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    files.push({
      name,
      rows,
      sha256: [...new Uint8Array(hash)].map((n) => n.toString(16).padStart(2, "0")).join(""),
    });
    zip.file(name, value);
  }
  const { review: r } = data;
  const tables: Record<string, CsvCell[][]> = {
    periods: [
      ["period", "program", "start", "end", "cohort", "exclude", "skill", "standard", "threshold"],
    ],
    attainment: [
      [
        "period",
        "row",
        "level",
        "name",
        "enrolled",
        "assessed",
        "eligible",
        "missing",
        "met",
        "status",
      ],
    ],
    sources: [
      [
        "period",
        "assignment",
        "version",
        "title",
        "course",
        "expected",
        "makeup",
        "mapped",
        "unmapped",
        "otherEdition",
        "fingerprint",
      ],
    ],
    activity: [
      [
        "period",
        "exams",
        "sittings",
        "students",
        "submissions",
        "manual",
        "pending",
        "hours",
        "excluded",
      ],
    ],
    history: [
      [
        "period",
        "assignment",
        "version",
        "question",
        "placement",
        "exposure",
        "mapping",
        "scored",
        "difficulty",
        "discrimination",
        "frequencies",
        "corrections",
        "reason",
      ],
    ],
  };
  const summary: CsvCell[][] = [["Program", "Period", "Coverage", "Attainment", "Rate"]];
  for (const [i, y] of r.years.entries()) {
    const p = r.filter.periods[i],
      n = i + 1,
      a = data.activity[i],
      c = y.rows[0].counts;
    summary.push([
      y.rows[0].name,
      y.period,
      c ? c.sufficient + "/" + c.enrolled : null,
      c ? c.met + "/" + c.sufficient : null,
      c ? researchRate(c.met, c.sufficient) : "Suppressed",
    ]);
    tables.periods.push([
      n,
      p.program,
      p.from,
      p.to,
      p.cohort,
      p.exclude,
      p.skill,
      p.standard,
      p.threshold,
    ]);
    for (const [j, row] of y.rows.entries()) {
      const v = row.counts;
      tables.attainment.push([
        n,
        j + 1,
        row.level,
        row.name,
        v?.enrolled,
        v?.assessed,
        v?.sufficient,
        v?.missing,
        v?.met,
        row.status,
      ]);
    }
    for (const s of y.sources)
      tables.sources.push([
        n,
        s.assignment,
        s.version,
        s.title,
        s.course,
        s.expected,
        s.makeup,
        s.mapped,
        s.unmapped,
        s.otherEdition,
        s.revision,
      ]);
    if (a)
      tables.activity.push([
        n,
        a.exams,
        a.sittings,
        a.students,
        a.submissions,
        a.manual,
        a.pending,
        a.hours,
        a.excluded,
      ]);
    for (const q of data.items[i])
      tables.history.push([
        n,
        q.assignment,
        q.version,
        q.question,
        q.placement,
        q.exposure,
        JSON.stringify(q.mapping),
        q.scored,
        q.difficulty,
        q.discrimination,
        q.distribution && JSON.stringify(q.distribution),
        JSON.stringify(q.corrections),
        q.reason,
      ]);
  }
  const table = (caption: string, rows: CsvCell[][]) =>
    '<div tabindex="0" role="region" aria-label="' +
    html(caption) +
    '"><table><caption>' +
    html(caption) +
    "</caption><thead><tr>" +
    rows[0].map((h) => '<th scope="col">' + html(h) + "</th>").join("") +
    "</tr></thead><tbody>" +
    rows
      .slice(1)
      .map(
        (row) =>
          "<tr>" +
          row
            .map((v, i) =>
              i ? "<td>" + html(v) + "</td>" : '<th scope="row">' + html(v) + "</th>",
            )
            .join("") +
          "</tr>",
      )
      .join("") +
    "</tbody></table></div>";
  const page =
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>' +
    html(title) +
    "</title><style>body{max-width:68rem;margin:4% auto;padding:1rem;font:1rem/1.55 system-ui;color:#172e43}h1{font:2rem Georgia}div{overflow:auto}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}th,td,caption{padding:.55rem;border-bottom:1px solid #bbcbd3;text-align:left}caption{font-weight:bold;text-transform:capitalize}p{max-width:75ch}</style><main><h1>" +
    html(title) +
    "</h1><p>" +
    html(cutoff) +
    " · " +
    id +
    "</p>" +
    table("Program attainment", summary) +
    [
      r.trend,
      ...data.warnings,
      ...data.changes,
      "Attempt policy · " +
        r.filter.policy +
        " · " +
        r.filter.scores +
        " scores · " +
        r.filter.minimum +
        " mapped items minimum · disclosure minimum " +
        r.minimum,
      ...researchMethods,
    ]
      .map((s) => "<p>" + html(s) + "</p>")
      .join("");
  await put("committee.html", page + "</main></html>", summary.length - 1);
  await put(
    "report.html",
    page +
      Object.entries(tables)
        .map(([k, v]) => table(k, v))
        .join("") +
      "</main></html>",
  );
  for (const [k, v] of Object.entries(tables)) await put(k + ".csv", buildCsv(v), v.length - 1);
  await put("dictionary.json", JSON.stringify(dictionary, null, 2));
  zip.file(
    "manifest.json",
    JSON.stringify(
      {
        id,
        cutoff,
        title,
        version: researchVersion,
        minimum: r.minimum,
        filter: r.filter,
        revision: data.revision,
        prior: data.prior,
        files,
      },
      null,
      2,
    ),
  );
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
