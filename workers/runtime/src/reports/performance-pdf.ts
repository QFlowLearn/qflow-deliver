import PDFDocument from "pdfkit/js/pdfkit.standalone.js";
import serif from "@fontsource/source-serif-4/files/source-serif-4-latin-400-normal.woff?inline";
import sans from "@fontsource/source-sans-3/files/source-sans-3-latin-400-normal.woff?inline";
import bold from "@fontsource/source-sans-3/files/source-sans-3-latin-600-normal.woff?inline";
import { reportContent, type PerformanceReport } from "@harbor/attempt-protocol";
import { LaunchRequestError } from "../launch/create-preview-attempt";

const ink = "#192B37",
  accent = "#00675E",
  muted = "#415460";
const left = 48,
  width = 516,
  bottom = 716;
type Face = "serif" | "sans" | "bold";
type Element = ReturnType<PDFKit.PDFDocument["struct"]>;

export async function renderReport(r: PerformanceReport) {
  const content = reportContent(r);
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
    for (const char of new Set(value))
      if (!source.hasGlyphForCodePoint(char.codePointAt(0)!))
        throw new LaunchRequestError(
          400,
          "The PDF fonts cannot print “" + char + "”. Use Latin text in the title and summaries.",
        );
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
  function table(section: typeof content.decisions, columns: number[]) {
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
      row(section.headers, true, 22);
    }
    room(60 + rowHeight(section.rows[0]));
    heading(false);
    for (const values of section.rows) {
      const h = rowHeight(values);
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
  paragraph(r.title, "serif", 23, ink, "H1", 7);
  paragraph(content.approval, "bold", 10, muted, "P", 3);
  paragraph(content.version, "sans", 9.5, muted, "P", 14);
  line(y);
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
        y + (i ? 22 : 7),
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
  y += metricHeight;
  line(y);
  y += 13;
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

  footer();
  root.end();
  doc.end();
  return result;
}
