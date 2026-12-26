import { disputed, worklist } from "./follow-up";
import type { RecordEntry } from "@harbor/attempt-protocol";

// Count people once. Unfinished work takes precedence, then waivers. A mixed
// demonstration is counted once in the check group if a check was required.
export function outcomes(students: RecordEntry[][], minimum: number) {
  if (!students.length) return "";
  let checked = 0,
    observed = 0,
    withdrawn = 0,
    waived = 0,
    open = 0;
  for (const entries of students) {
    const active = entries.filter((e) => e.status !== "Withdrawn");
    if (!active.length) withdrawn++;
    else if (active.some((e) => !["Verified", "Waived"].includes(e.status))) open++;
    else if (active.some((e) => e.status === "Waived")) waived++;
    else if (active.some((e) => e.check)) checked++;
    else observed++;
  }
  const total = students.length,
    verified = checked + observed,
    active = total - withdrawn;
  const small = (n: number) => n > 0 && n < minimum;
  if (total < minimum || [active, withdrawn, waived, open, verified].some(small))
    return "Follow-up suppressed for this cohort.";
  return (
    "Follow-up · " +
    verified +
    " of " +
    active +
    " verified" +
    (small(checked) || small(observed)
      ? " (methods suppressed)"
      : " (" + checked + " check, " + observed + " observed)") +
    ", " +
    waived +
    " waived, " +
    open +
    " open, " +
    withdrawn +
    " withdrawn."
  );
}
export async function outcomeSummary(
  db: D1Database,
  id: string,
  results: string[],
  minimum: number,
) {
  const tenant = await db
    .prepare(
      "SELECT s.tenant_id FROM assignments a JOIN assessments s ON s.id=a.assessment_id WHERE a.id=? AND EXISTS(SELECT 1 FROM follow_up_events WHERE assignment_id=a.id)",
    )
    .bind(id)
    .first<string>("tenant_id");
  if (!tenant) return "";
  const cohort = new Set(results);
  const students = new Map<string, RecordEntry[]>();
  const { rows } = await worklist(db, id, tenant, null);
  for (const row of rows) {
    const last = row.history.at(-1);
    if (!last || !row.source || !cohort.has(row.source.result)) continue;
    const entries = students.get(row.learner) ?? [];
    entries.push(disputed(row.status) ? { ...last, status: "Open" } : last);
    students.set(row.learner, entries);
  }
  return outcomes([...students.values()], minimum);
}
