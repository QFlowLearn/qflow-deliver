import {
  evidenceKinds,
  type FrameworkPreview,
  type Requirement,
  type ReviewCycle,
  type RegisterRow,
  type Measure,
  type ProgramSource,
  type ReviewEntry,
  type Gap,
  type EvidenceLink,
} from "@harbor/attempt-protocol";

export function previewFramework(raw: string, prior: Requirement[]): FrameworkPreview {
  const errors: string[] = [],
    changes: string[] = [],
    requirements: Requirement[] = [];
  const known = new Map(prior.map((r) => [r.code, r]));
  const lines = raw.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (lines.shift()?.trim() !== "Code\tParent\tRequirement\tEvidence\tPrevious")
    errors.push("Use the five tab-separated template headings.");
  const codes = new Map<string, Requirement>();
  for (const [i, line] of lines.entries()) {
    if (!line.trim()) continue;
    const [code, parent, wording, types = "", previous = "", ...extra] = line
      .split("\t")
      .map((s) => s.trim());
    const label = "Line " + (i + 2);
    if (
      !/^[a-z0-9][a-z0-9_.-]{0,49}$/i.test(code) ||
      !wording ||
      wording.length > 300 ||
      extra.length
    ) {
      errors.push(label + " · Check the code, wording and columns.");
      continue;
    }
    if (codes.has(code)) {
      errors.push("Duplicate code " + code);
      continue;
    }
    const names = types.split(",").map((s) => s.trim());
    const requires = evidenceKinds.filter((t) => names.includes(t));
    if (!requires.length || requires.length !== names.length)
      errors.push(code + " · Choose distinct evidence types from the template.");
    const before = previous
      ? previous.split(",").map((s) => s.trim())
      : known.has(code)
        ? [code]
        : [];
    if (new Set(before).size !== before.length) errors.push(code + " · Duplicate previous code");
    for (const p of before) if (!known.has(p)) errors.push(code + " · Unknown previous code " + p);
    const row = { code, parent, wording, requires, previous: before };
    requirements.push(row);
    codes.set(code, row);
    const old = known.get(code);
    if (!old) changes.push("New · " + code);
    else {
      if (old.wording !== wording) changes.push(code + " · Wording changed from " + old.wording);
      if (old.parent !== parent || String(old.requires) !== String(requires))
        changes.push(code + " · Hierarchy or evidence changed");
    }
  }
  if (!requirements.length || requirements.length > 500) errors.push("Provide 1–500 requirements.");
  for (const r of requirements) {
    const seen = new Set([r.code]);
    let p = r.parent;
    while (p) {
      if (seen.has(p)) {
        errors.push(r.code + " · Circular hierarchy");
        break;
      }
      seen.add(p);
      const parent = codes.get(p);
      if (!parent) {
        errors.push(r.code + " · Missing parent " + p);
        break;
      }
      p = parent.parent;
    }
  }
  for (const r of prior) {
    const next = requirements.filter((n) => n.previous.includes(r.code));
    if (!next.length) changes.push("Retired · " + r.code);
    else
      changes.push(
        (next.length > 1 ? "Split · " : "Crosswalk · ") +
          r.code +
          " → " +
          next.map((n) => n.code).join(", "),
      );
  }
  return { requirements, errors, changes };
}
// Targets have at most two decimal places. Compare integer counts before display rounding.
export function reaches(m: Measure, target: number) {
  return m.eligible > 0 && m.met * 10000 >= Math.round(target * 100) * m.eligible;
}
const display = (n: number) => String(Number(n.toFixed(2)));
export function rate(m: Measure, target: number) {
  if (!m.eligible) return "No eligible students";
  const actual = (m.met * 100) / m.eligible;
  return (
    m.met +
    " of " +
    m.eligible +
    " · " +
    display(actual) +
    "% · " +
    (reaches(m, target)
      ? "Target met"
      : (target - actual < 0.005 ? "<0.005" : display(target - actual)) +
        " percentage points below target")
  );
}
export function trend(old: Measure, current: Measure) {
  if (!old.eligible || !current.eligible) return "No trend · Missing denominator";
  if (old.method !== current.method)
    return "No trend · Different method, mapping or denominator definition";
  const delta = 100 * (current.met / current.eligible - old.met / old.eligible);
  return (delta > 0 ? "+" : "") + display(delta) + " percentage points · Observed change only";
}
export function register(
  cycle: ReviewCycle,
  events: ReviewEntry[],
  sources: ProgramSource[],
  today: string,
): RegisterRow[] {
  const catalog = new Map(sources.map((s) => [s.id, s]));
  const byCode = new Map<string, ReviewEntry[]>();
  for (const e of events) {
    const list = byCode.get(e.code) ?? [];
    list.push(e);
    byCode.set(e.code, list);
  }
  return cycle.receipt.requirements.map((requirement) => {
    const history = byCode.get(requirement.code) ?? [];
    const last = (...names: string[]) => history.findLast((e) => names.includes(e.action));
    const owner = last("Assign", "Finding");
    const finding = last("Finding");
    const decision = last("Close", "Monitor");
    const maps = history.filter((e) => e.action === "Map");
    const links: EvidenceLink[] = history
      .filter((e) => e.action === "Link")
      .map((entry) => {
        const source = entry.kind === "Document" ? undefined : catalog.get(entry.source!);
        const review = history.findLast(
          (e) => e.basis?.includes(entry.id) && ["Accept", "Return evidence"].includes(e.action),
        );
        let status: Gap = "Sufficient",
          why = "Reviewed and accepted";
        if (entry.kind !== "Document" && !source) {
          status = "Missing";
          why = "Edition unavailable or outside program scope";
        } else if (source?.issue) {
          status = source.issue;
          why = source.summary;
        } else if (source?.replacement || (entry.expires && entry.expires < today)) {
          status = "Stale";
          why = source?.replacement ? "Replaced by " + source.replacement : "Reference expired";
        } else if (source && source.kind !== entry.kind) {
          status = "Incompatible";
          why = "Wrong evidence type";
        } else if (!review || review.action !== "Accept") {
          status = "Awaiting approval";
          why = review ? "Returned for revision" : "Needs committee review";
        }
        return { entry, source, status, why };
      });
    const accepted = links.filter((l) => l.status === "Sufficient");
    const latest = links.filter((l) => l.entry.checkpoint === cycle.checkpoints.at(-1));
    const missing = requirement.requires.filter(
      (k) => !latest.some((l) => l.entry.kind === k && l.status === "Sufficient"),
    );
    const gaps = new Set<Gap>();
    for (const l of latest)
      if (
        l.status === "Suppressed" ||
        l.status === "Incompatible" ||
        l.status === "Awaiting approval"
      )
        gaps.add(l.status);
    for (const k of missing) {
      const candidates = latest.filter((l) => l.entry.kind === k);
      if (!candidates.length) gaps.add("Missing");
      for (const l of candidates) gaps.add(l.status);
    }
    const reviewed = decision?.basis ?? [];
    const revisit = !!decision && reviewed.some((n) => !accepted.some((l) => l.entry.id === n));
    if (revisit) gaps.add("Stale");
    const measures = accepted
      .filter((l) => l.source?.measure)
      .sort(
        (a, b) => a.entry.checkpoint!.localeCompare(b.entry.checkpoint!) || a.entry.id - b.entry.id,
      );
    const current = measures.at(-1),
      prior = measures.findLast((l) => l.entry.checkpoint !== current?.entry.checkpoint);
    const m = current?.source?.measure;
    const measurement = m ? current!.entry.checkpoint + " · " + rate(m, cycle.target) : "";
    const change =
      prior && m
        ? prior.entry.origin || current?.entry.origin
          ? "No trend · Crosswalk requires a new baseline"
          : trend(prior.source!.measure!, m)
        : "";
    const taught = new Set(maps.filter((e) => e.coverage === "Taught").map((e) => e.mapping));
    const assessed = new Set(maps.filter((e) => e.coverage === "Assessed").map((e) => e.mapping));
    const coverage =
      new Set(maps.map((e) => e.mapping)).size +
      " mapped · " +
      taught.size +
      " taught · " +
      assessed.size +
      " assessed · " +
      latest.filter((l) => l.status === "Suppressed").length +
      " suppressed";
    const step = last(
      "Finding",
      "Submit action",
      "Return action",
      "Implemented",
      "Close",
      "Monitor",
    );
    const next = revisit
      ? "Revisit decision"
      : step?.action === "Close"
        ? "Closed"
        : step?.action === "Implemented"
          ? "Remeasure"
          : step?.action === "Submit action"
            ? "Review action"
            : step?.action === "Monitor"
              ? "Monitor"
              : finding
                ? "Submit action"
                : missing.length
                  ? "Collect evidence"
                  : "Committee review";
    return {
      requirement,
      history,
      links,
      missing,
      owner: owner?.owner ?? finding?.owner ?? cycle.owner,
      due: last("Assign", "Monitor", "Finding")?.due ?? cycle.due,
      gaps: !missing.length && !revisit ? ["Sufficient" as const, ...gaps] : [...gaps],
      coverage,
      decision,
      finding,
      next,
      revisit,
      measurement,
      trend: change,
    };
  });
}
