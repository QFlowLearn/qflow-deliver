import type {
  CycleDefinition,
  FrameworkPreview,
  ProgramSource,
  RegisterRow,
  ReviewCycle,
  ReviewEntry,
} from "@harbor/attempt-protocol";
import { reject } from "../institution/catalog";
import { reaches } from "./register";
export function field(value: unknown, label: string, max = 500) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max)
    reject("Check " + label + " (1–" + max + " characters).");
  return value.trim();
}
export function day(v: unknown) {
  const s = field(v, "date", 10);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(s) ||
    !Number.isFinite(Date.parse(s)) ||
    new Date(s).toISOString().slice(0, 10) !== s
  )
    reject("Use valid calendar dates.");
  return s;
}
type Input = Record<string, unknown>;
export function definition(b: Input, receipt: FrameworkPreview, raw: string): CycleDefinition {
  if (receipt.errors.length) reject(receipt.errors.join(" "));
  const from = day(b.from),
    to = day(b.to),
    due = day(b.due);
  const checkpoints = field(b.checkpoints, "annual checkpoints").split(",").map(day);
  if (
    from > to ||
    due < from ||
    due > to ||
    checkpoints.some((v, i) => v < from || v > to || (i > 0 && v <= checkpoints[i - 1]))
  )
    reject("Use ordered checkpoints and a due date within the cycle.");
  const target = Number(b.target);
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(String(b.target)) || target > 100)
    reject("Enter a percentage up to two decimal places.");
  return {
    from,
    to,
    due,
    checkpoints,
    target,
    raw,
    receipt,
    name: field(b.name, "cycle name", 120),
    edition: field(b.edition, "edition", 80),
    committee: field(b.committee, "committee", 150),
    owner: field(b.owner, "owner", 120),
    reference: field(b.reference, "framework reference"),
    cohort: field(b.cohort, "cohort", 120),
  };
}
type Change = Omit<ReviewEntry, "actor" | "at" | "id">;
export function change(
  b: Input,
  row: RegisterRow,
  cycle: ReviewCycle,
  sources: ProgramSource[],
  today: string,
): Change {
  const action = field(b.action, "action"),
    code = row.requirement.code;
  const publicSummary =
    ["Finding", "Implemented", "Monitor", "Close"].includes(action) && b.publicSummary
      ? field(b.publicSummary, "external review summary", 300)
      : undefined;
  const event = { action, code, publicSummary, reason: field(b.reason, "rationale") };
  const step = row.history.findLast((h) =>
    ["Finding", "Submit action", "Return action", "Implemented", "Close", "Monitor"].includes(
      h.action,
    ),
  );
  const checkpoint = () => {
    const date = day(b.checkpoint);
    if (!cycle.checkpoints.includes(date)) reject("Select a cycle checkpoint.");
    return date;
  };
  switch (action) {
    case "Assign":
      return { ...event, owner: field(b.owner, "owner", 120), due: day(b.due) };
    case "Map": {
      const coverage = field(b.coverage, "coverage");
      if (!["Taught", "Assessed", "Documentary"].includes(coverage))
        reject("Choose a coverage type.");
      return {
        ...event,
        mapping: field(b.mapping, "competency, course or document code"),
        edition: field(b.edition, "mapping edition", 100),
        coverage,
      };
    }
    case "Link": {
      const point = checkpoint();
      const access = field(b.access, "access");
      if (!["Committee", "External"].includes(access)) reject("Select access conditions.");
      if (b.source === "Document") {
        const reference = field(b.reference, "institutional reference");
        if (
          !/^https:\/\/[^\s?#@]+$/i.test(reference) &&
          !/^[A-Za-z0-9][\w./-]{0,119}$/.test(reference)
        )
          reject("Use a permanent HTTPS link without credentials or an institutional record code.");
        if (
          /^https:/i.test(reference) &&
          (!URL.canParse(reference) || !new URL(reference).hostname)
        )
          reject("Use a valid permanent HTTPS link.");
        const expires = day(b.expires);
        if (expires < point || expires < today)
          reject("Use a reference valid through the checkpoint.");
        return {
          ...event,
          kind: "Document",
          checkpoint: point,
          access,
          expires,
          reference,
          edition: field(b.edition, "document edition", 100),
        };
      }
      const source = sources.find((s) => s.id === b.source);
      if (!source) reject("Choose program evidence.");
      if (
        source.date > point ||
        source.date <= (cycle.checkpoints.filter((c) => c < point).at(-1) ?? "") ||
        source.date < cycle.from
      )
        reject("Select the checkpoint covering this evidence period.");
      if (row.links.some((l) => l.entry.source === source.id && l.entry.checkpoint === point))
        reject("This edition is already linked.");
      return {
        ...event,
        checkpoint: point,
        access,
        source: source.id,
        kind: source.kind,
        edition: source.edition,
        mapping: source.mapping,
      };
    }
    case "Accept":
    case "Return evidence": {
      const link = row.links.find((l) => l.entry.id === Number(b.link));
      if (!link || !["Sufficient", "Awaiting approval"].includes(link.status))
        reject("Select current, compatible evidence.");
      if (
        action === "Accept" &&
        link.entry.kind === "Attainment" &&
        row.links.some(
          (l) =>
            l.entry.kind === "Attainment" &&
            l.entry.checkpoint === link.entry.checkpoint &&
            l.status === "Sufficient" &&
            l !== link,
        )
      )
        reject("Return the prior measurement before accepting a different one.");
      return { ...event, basis: [link.entry.id] };
    }
    case "Finding":
      if (row.finding && step?.action !== "Close") reject("Finish the open action first.");
      return {
        ...event,
        owner: field(b.owner, "responsible person", 120),
        plan: field(b.plan, "planned change"),
        success: field(b.success, "success criterion"),
        expected: field(b.expected, "expected evidence"),
        due: day(b.due),
        checkpoint: checkpoint(),
      };
    case "Submit action":
      if (!row.finding || !step || !["Finding", "Return action", "Monitor"].includes(step.action))
        reject("Open a finding or return the action first.");
      return event;
    case "Return action":
    case "Implemented":
      if (step?.action !== "Submit action") reject("Submit the implementation first.");
      return event;
    case "Monitor":
      return {
        ...event,
        due: day(b.due),
        basis: row.links.filter((l) => l.status === "Sufficient").map((l) => l.entry.id),
      };
    case "Close": {
      if (
        row.finding &&
        !row.history.some((h) => h.action === "Implemented" && h.id > row.finding!.id)
      )
        reject("Confirm implementation before reviewing effectiveness.");
      const point = cycle.checkpoints.at(-1)!;
      if (row.finding && point < row.finding.checkpoint!)
        reject("Remeasure at the planned checkpoint.");
      const support = row.links.filter(
        (l) => l.status === "Sufficient" && l.entry.checkpoint === point,
      );
      if (row.missing.length || !support.length)
        reject("Closure requires all current, accepted evidence.");
      if (
        row.requirement.requires.includes("Attainment") &&
        !support.some((l) => l.source?.measure && reaches(l.source.measure, cycle.target))
      )
        reject("Attainment is below target. Continue monitoring.");
      if (
        row.finding &&
        support.some((l) => l.source?.measure && l.source.date < row.finding!.checkpoint!)
      )
        reject("The result predates the planned remeasurement.");
      const implemented = row.history.findLast((h) => h.action === "Implemented");
      if (
        row.finding &&
        implemented &&
        support.some(
          (l) =>
            l.source?.measure &&
            !row.history.some(
              (e) =>
                e.action === "Accept" && e.id > implemented.id && e.basis?.includes(l.entry.id),
            ),
        )
      )
        reject("Review the new measurement after implementation.");
      return {
        ...event,
        basis: row.links
          .filter((l) => support.includes(l) || (l.status === "Sufficient" && l.source?.measure))
          .map((l) => l.entry.id),
      };
    }
    default:
      return reject("Unknown review action.");
  }
}
