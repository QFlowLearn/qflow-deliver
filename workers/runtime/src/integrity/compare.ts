import type { Comparison, ComparisonLine } from "@harbor/attempt-protocol";
export interface Placement {
  revision: string;
  position: number;
  group: string;
  issue: string;
  choice: string | null;
  correct: boolean;
}
function index(rows: Placement[]) {
  const map = new Map<string, Placement[]>();
  for (const row of rows) {
    const list = map.get(row.revision) ?? [];
    list.push(row);
    map.set(row.revision, list);
  }
  return map;
}
// A cohort contributes at most one response per exact revision per submission.
export function frequencies(cohort: Placement[][]) {
  const counts = new Map<string, { answered: number; choices: Map<string, number> }>();
  for (const rows of cohort)
    for (const [key, items] of index(rows)) {
      const [item] = items;
      if (items.length !== 1 || item.issue || !item.choice) continue;
      const entry = counts.get(key) ?? { answered: 0, choices: new Map<string, number>() };
      entry.answered++;
      entry.choices.set(item.choice, (entry.choices.get(item.choice) ?? 0) + 1);
      counts.set(key, entry);
    }
  return counts;
}
export function compare(
  left: Placement[],
  right: Placement[],
  counts: ReturnType<typeof frequencies>,
): Comparison {
  const a = index(left),
    b = index(right);
  const result: Comparison = {
    lines: [],
    answered: 0,
    matches: 0,
    correct: 0,
    errors: 0,
    excluded: 0,
    omitted: 0,
    uniqueLeft: 0,
    uniqueRight: 0,
    groups: 0,
    matchingGroups: 0,
  };
  const units = new Map<string, boolean>();
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const aa = a.get(key) ?? [],
      bb = b.get(key) ?? [];
    for (let i = 0; i < Math.max(aa.length, bb.length); i++) {
      const x = aa[i],
        y = bb[i];
      const line: ComparisonLine = {
        left: x?.position ?? null,
        right: y?.position ?? null,
        revision: key,
        group: x?.group || y?.group || "",
        outcome: "",
      };
      result.lines.push(line);
      if (aa.length > 1 || bb.length > 1) {
        line.outcome = "Repeated revision";
        continue;
      }
      if (!x || !y) {
        line.outcome = "Not shared";
        if (x) result.uniqueLeft++;
        else result.uniqueRight++;
        continue;
      }
      const issues = new Set([x.issue, y.issue].filter(Boolean));
      if (issues.size) {
        line.outcome = [...issues].join(" · ");
        if (issues.has("Excluded")) result.excluded++;
        continue;
      }
      if (!x.choice || !y.choice) {
        line.outcome = "Omission";
        result.omitted++;
        continue;
      }
      if (x.group !== y.group) {
        line.outcome = "Different stimulus";
        continue;
      }
      const same = x.choice === y.choice;
      if (same && x.correct !== y.correct) {
        line.outcome = "Inconsistent scoring";
        continue;
      }
      const unit = x.group ? "group:" + x.group : "question:" + key;
      units.set(unit, (units.get(unit) ?? true) && same);
      result.answered++;
      if (!same) {
        line.outcome = "Different";
        continue;
      }
      result.matches++;
      if (x.correct) {
        result.correct++;
        line.outcome = "Same correct";
      } else {
        result.errors++;
        line.outcome = "Same incorrect";
        const stats = counts.get(key);
        if (stats)
          line.frequency = { same: stats.choices.get(x.choice) ?? 0, answered: stats.answered };
      }
    }
  }
  result.groups = units.size;
  result.matchingGroups = [...units.values()].filter(Boolean).length;
  return result;
}
export function receiptBursts(times: string[]) {
  const minutes = new Map<string, number>();
  for (const time of times) {
    const minute = new Date(time).toISOString().slice(0, 16) + "Z";
    minutes.set(minute, (minutes.get(minute) ?? 0) + 1);
  }
  return [...minutes].filter(([, n]) => n > 1).map(([minute, count]) => ({ minute, count }));
}
