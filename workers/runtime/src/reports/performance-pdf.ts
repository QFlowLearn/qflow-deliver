import PDFDocument from "pdfkit/js/pdfkit.standalone.js";
import serif from "@fontsource/source-serif-4/files/source-serif-4-latin-400-normal.woff?inline";
import sans from "@fontsource/source-sans-3/files/source-sans-3-latin-400-normal.woff?inline";
import bold from "@fontsource/source-sans-3/files/source-sans-3-latin-600-normal.woff?inline";
import {
  annualSubject,
  annualTables,
  annualNotes,
  type AnnualPacket,
  reportContent,
  type PerformanceReport,
} from "@harbor/attempt-protocol";
import { LaunchRequestError } from "../launch/create-preview-attempt";

const ink = "#192B37",
  accent = "#00675E",
  muted = "#415460";
const left = 48,
  width = 516,
  bottom = 716;
type Face = "serif" | "sans" | "bold";
type Element = ReturnType<PDFKit.PDFDocument["struct"]>;

function documentLayout(
  r: { title: string; distribution: string },
  content: { label: string; edition: string },
) {
  const doc = new PDFDocument({
    autoFirstPage: false,
    margin: 0,
    size: "LETTER",
    tagged: true,
    lang: "en-US",
    displayTitle: true,
    pdfVersion: "1.7",
    info: {
      Title: content.label + " - " + r.title,
      Creator: "QFlow Deliver",
      Producer: "QFlow Deliver",
    },
  });
  let missingGlyph: string | undefined;
  const chunks: Buffer[] = [];
  const result = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  for (const [key, data] of Object.entries({ serif, sans, bold }))
    doc.registerFont(key, Buffer.from(data.split(",")[1], "base64"));
  const root = doc.struct("Document");
  doc.addStructure(root);
  let y = 0,
    page = 0;
  function font(face: Face, size: number) {
    return doc.font(face).fontSize(size);
  }
  function height(value: string, w: number, face: Face, size: number) {
    return font(face, size).heightOfString(value, { width: w, lineGap: 1 });
  }
  function write(
    value: string,
    x: number,
    top: number,
    w: number,
    face: Face,
    size: number,
    color: string,
    tag: string,
    parent: Element = root,
  ) {
    if (!value) return;
    // The embedded subsets must never silently produce a missing-glyph box.
    font(face, size);
    const source = (
      doc as unknown as { _font: { font: { hasGlyphForCodePoint: (n: number) => boolean } } }
    )._font.font;
    // Drain the stream even when this edition must fall back to HTML.
    // Throwing mid-layout leaves PDFKit's pending writes in the worker.
    for (const char of new Set(value))
      if (!source.hasGlyphForCodePoint(char.codePointAt(0)!)) missingGlyph ??= char;
    if (tag === "Artifact") doc.markContent(tag, { type: "Pagination" });
    else parent.add(doc.struct(tag, {}, doc.markStructureContent(tag)));
    doc.fillColor(color).text(value, x, top, { width: w, lineGap: 1 });
    doc.endMarkedContent();
  }
  function line(top: number, color = "#C7D0D1", weight = 0.55) {
    doc.markContent("Artifact", { type: "Layout" });
    doc
      .moveTo(left, top)
      .lineTo(left + width, top)
      .lineWidth(weight)
      .stroke(color);
    doc.endMarkedContent();
  }
  function footer() {
    line(736, ink, 0.75);
    write(r.distribution, left, 744, 410, "sans", 10, muted, page === 1 ? "P" : "Artifact");
    write("Page " + page, 515, 744, 65, "bold", 10, ink, "Artifact");
  }
  function newPage() {
    if (page) footer();
    page++;
    doc.addPage();
    line(38, accent, 2);
    write(
      content.label.toUpperCase(),
      left,
      47,
      330,
      "bold",
      10,
      accent,
      page === 1 ? "P" : "Artifact",
    );
    write(content.edition, 382, 47, 182, "sans", 10, muted, page === 1 ? "P" : "Artifact");

    y = page === 1 ? 77 : 80;
  }
  function room(h: number) {
    if (y + h > bottom) newPage();
  }
  function paragraph(
    value: string,
    face: Face = "sans",
    size = 11,
    color = ink,
    tag = "P",
    gap = 5,
  ) {
    if (!value) return;
    const h = height(value, width, face, size);
    room(h + gap);
    write(value, left, y, width, face, size, color, tag);
    y += h + gap;
  }
  function table(
    section: { title: string; rows: string[][]; headers: string[] },
    columns: number[],
  ) {
    if (!section.rows.length) return;
    let table = doc.struct("Table");
    function rowHeight(row: string[]) {
      return (
        Math.max(...row.map((v, i) => height(v, columns[i] - 10, i ? "sans" : "bold", 10.5))) + 14
      );
    }
    function row(values: string[], head: boolean, h: number) {
      const tr = doc.struct("TR");
      table.add(tr);
      let x = left;
      values.forEach((v, i) => {
        write(
          v,
          x,
          y + (head ? 3 : 6),
          columns[i] - 10,
          head || !i ? "bold" : "sans",
          head ? 10 : 10.5,
          head ? accent : ink,
          head ? "TH" : "TD",
          tr,
        );
        x += columns[i];
      });
      tr.end();
      y += h;
      line(y, head ? accent : undefined);
    }
    function heading(continued: boolean) {
      paragraph(section.title + (continued ? " (continued)" : ""), "serif", 17, ink, "H2", 4);
      root.add(table);
      row(
        section.headers,
        true,
        Math.max(22, ...section.headers.map((v, i) => height(v, columns[i] - 10, "bold", 10) + 7)),
      );
    }
    room(60 + rowHeight(section.rows[0]));
    heading(false);
    for (const values of section.rows) {
      const h = rowHeight(values);
      if (h > bottom - 160)
        throw new LaunchRequestError(400, "Shorten the display label to fit a printed table row.");
      if (y + h > bottom) {
        table.end();
        newPage();
        // Each continuation has its own accessible heading and column headers.
        table = doc.struct("Table");
        heading(true);
      }
      row(values, false, h);
    }
    table.end();
    y += 16;
  }
  newPage();
  async function finish() {
    footer();
    root.end();
    doc.end();
    const bytes = await result;
    if (missingGlyph)
      throw new LaunchRequestError(
        400,
        "The PDF fonts cannot print “" + missingGlyph + "”. Use the HTML edition.",
      );
    return bytes;
  }
  return {
    doc,
    root,
    font,
    height,
    write,
    line,
    room,
    paragraph,
    table,
    finish,
    get y() {
      return y;
    },
    set y(v: number) {
      y = v;
    },
  };
}
export async function renderAnnual(r: AnnualPacket) {
  const layout = documentLayout(
    { title: r.program, distribution: "Academic review committee" },
    { label: "Annual accreditation review", edition: "Approved " + r.date.slice(0, 10) },
  );
  const { paragraph, room, table, finish } = layout;
  paragraph(r.program, "serif", 23, ink, "H1", 4);
  paragraph(annualSubject(r), "bold", 13, accent, "P", 3);
  paragraph(r.id, "sans", 10, muted, "P", 12);
  paragraph(r.trend, "bold", 14, ink, "P", 4);
  paragraph(
    "Target: " +
      r.filter.target +
      "% of students with sufficient evidence. Minimum: " +
      r.filter.minimum +
      (r.filter.minimum === 1 ? " scored mapped item." : " scored mapped items."),
    "sans",
    11,
    muted,
    "P",
    14,
  );
  const [summary, ...detail] = annualTables(r);
  table(summary, summary.columns);
  const [decision, ...notes] = annualNotes(r);
  function section(block: typeof decision) {
    room(85);
    paragraph(block.title, "serif", 17, ink, "H2");
    for (const text of block.lines) paragraph(text, "sans", 10.5, ink);
    layout.y += 10;
  }
  section(decision);
  for (const t of detail) table(t, t.columns);
  for (const block of notes) section(block);
  return finish();
}
export async function renderReport(r: PerformanceReport) {
  const content = reportContent(r);
  const layout = documentLayout(r, content);
  const { paragraph, doc, root, font, height, write, line, table, room, finish } = layout;
  paragraph(r.title, "serif", 23, ink, "H1", 7);
  paragraph(content.approval, "bold", 10, muted, "P", 3);
  paragraph(content.version, "sans", 9.5, muted, "P", 14);
  line(layout.y);
  const metrics = doc.struct("Table");
  root.add(metrics);
  const valueSize = content.metrics.some((pair) => font("serif", 17).widthOfString(pair[1]) > 125)
    ? 13
    : 17;
  const metricHeight = Math.max(
    56,
    ...content.metrics.map((pair) => height(pair[1], 127, "serif", valueSize) + 29),
  );
  for (const i of [0, 1]) {
    const tr = doc.struct("TR");
    metrics.add(tr);
    content.metrics.forEach((pair, j) =>
      write(
        pair[i],
        left + j * 129,
        layout.y + (i ? 22 : 7),
        127,
        i ? "serif" : "bold",
        i ? valueSize : 10,
        i ? ink : muted,
        i ? "TD" : "TH",
        tr,
      ),
    );
    tr.end();
  }
  metrics.end();
  layout.y += metricHeight;
  line(layout.y);
  layout.y += 13;
  paragraph(content.impact, "bold", 12);
  paragraph(content.warning, "bold", 11);
  paragraph(r.summary);
  paragraph(content.scope, "sans", 10, muted, "P", 15);
  table(content.decisions, [45, 76, 76, 319]);
  if (!r.decisions.length) paragraph("No items required a faculty decision.");
  table(content.statistics, [48, 234, 234]);
  room(96);
  paragraph("Method and scope", "bold", 11, accent, "H2", 3);
  for (const note of content.notes) paragraph(note, "sans", 9.5, muted, "P", 3);

  return finish();
}

export function renderAccreditation(title: string, date: string, rows: string[][]) {
  const layout = documentLayout(
    { title, distribution: "External review" },
    { label: "Evidence index", edition: date },
  );
  layout.paragraph(title, "serif", 23, ink, "H1", 6);
  layout.paragraph("Evidence index · " + date, "bold", 12, accent, "P", 15);
  for (const [code, wording, status, decision, items] of rows) {
    layout.room(120);
    layout.paragraph(code + " · " + wording, "bold", 13, ink, "H2", 6);
    layout.paragraph(status, "bold", 11, accent);
    layout.paragraph(decision, "sans", 10.5, ink);
    layout.paragraph(items, "sans", 10, muted, "P", 16);
  }
  return layout.finish();
}
