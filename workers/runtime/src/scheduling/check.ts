import type { ExamSchedule, ScheduleWorkspace, Sitting } from "@harbor/attempt-protocol";
import { LaunchRequestError } from "../launch/create-preview-attempt";
import { roomWindow } from "./time";

function strings(input: unknown): input is string[] {
  return (
    Array.isArray(input) &&
    input.every((v) => typeof v === "string" && v.length > 0 && v.length < 512)
  );
}
function validRoom(r: Partial<Sitting>): boolean {
  return (
    !!r &&
    (r.proctored === undefined || typeof r.proctored === "boolean") &&
    [r.name, r.opens, r.lastStart, r.close, r.instructions].every(
      (v) => typeof v === "string" && v.length <= 4000,
    ) &&
    (r.mode === "remote" || r.mode === "on-site") &&
    Number.isSafeInteger(r.capacity) &&
    strings(r.learners) &&
    strings(r.supervisors)
  );
}
export function parsePlan(value: unknown): ExamSchedule {
  const p = value as Partial<ExamSchedule>;
  if (
    !p ||
    typeof p.zone !== "string" ||
    typeof p.originalId !== "string" ||
    !(p.gradePolicy === "" || p.gradePolicy === "absence-only") ||
    !Array.isArray(p.rooms) ||
    p.rooms.length > 60 ||
    !p.rooms.every(validRoom)
  )
    throw new LaunchRequestError(400, "Invalid schedule fields");
  return {
    changeReason: typeof p.changeReason === "string" ? p.changeReason.trim().slice(0, 500) : "",
    zone: p.zone.trim(),
    originalId: p.originalId.trim(),
    gradePolicy: p.gradePolicy,
    rooms: p.rooms.map(
      ({
        proctored,
        name,
        mode,
        instructions,
        capacity,
        opens,
        lastStart,
        close,
        supervisors,
        learners,
      }) => ({
        ...(proctored ? { proctored } : {}),
        name: name.trim(),
        mode,
        instructions: instructions.trim(),
        capacity,
        opens,
        lastStart,
        close,
        supervisors,
        learners,
      }),
    ),
  };
}
export function checkPlan(plan: ExamSchedule, ids: Set<string>, staff: Set<string>) {
  const issues: ScheduleWorkspace["issues"] = [];
  const seen = new Set<string>(),
    names = new Set<string>();
  const windows = new Map<number, ReturnType<typeof roomWindow>>();
  if (!ids.size) issues.push({ message: "Add assignment targets before publishing." });
  if (!plan.rooms.length) issues.push({ message: "Add a sitting." });
  plan.rooms.forEach((r, room) => {
    const error = (message: string) => issues.push({ room, message });
    const key = r.name.toLowerCase();
    if (!key || names.has(key)) error("Give each sitting a unique name.");
    names.add(key);
    if (!r.instructions) error("Enter a location or remote joining instructions.");
    if (!r.learners.length) error("Assign students or remove the empty sitting.");
    if (r.capacity < 1 || r.learners.length > r.capacity)
      error("Increase capacity or move students.");
    if (r.supervisors.some((id) => !staff.has(id)))
      error("Remove unavailable supervisors or restore their grant.");
    if (!r.supervisors.length)
      issues.push({ room, message: "No supervisor assigned.", warning: true });
    for (const learner of r.learners) {
      if (!ids.has(learner))
        issues.push({ learner, room, message: "Remove this unknown roster ID." });
      if (seen.has(learner))
        issues.push({ learner, room, message: "Duplicate placement. Keep one sitting." });
      seen.add(learner);
    }
    try {
      windows.set(room, roomWindow(r, plan.zone));
    } catch (e) {
      error(e instanceof Error ? e.message : "Check the time zone.");
    }
  });
  for (const learner of ids)
    if (!seen.has(learner)) issues.push({ learner, message: "Assign this student to a sitting." });
  return { issues, windows };
}
