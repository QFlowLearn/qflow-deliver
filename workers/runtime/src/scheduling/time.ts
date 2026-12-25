import type {
  AssignmentLearnerOverrideRecord,
  AssignmentPolicySnapshot,
  EffectiveAccommodationSnapshot,
  Sitting,
  StudentSitting,
} from "@harbor/attempt-protocol";
import { resolveAccommodationTimingEvidence } from "@harbor/attempt-protocol";
import { applyAssignmentLearnerPolicyOverrides } from "../routes/instructor/services/policy-overrides";

// A wall clock time must round-trip exactly once. Sample both sides of
// the local date to discover both offsets during a daylight saving transition.
export function instant(wall: string, zone: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(wall)) throw Error("Enter a local date and time");
  const utc = Date.parse(wall + ":00Z");
  const format = new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const local = (ms: number) => format.format(ms).replace(" ", "T");
  const candidates = new Set<number>();
  for (const delta of [-86400000, 0, 86400000]) {
    const probe = utc + delta;
    const candidate = utc + probe - Date.parse(local(probe) + ":00Z");
    if (local(candidate) === wall) candidates.add(candidate);
  }
  if (candidates.size !== 1)
    throw Error("Choose an unambiguous time outside the daylight-saving gap or repeated hour");
  return [...candidates][0]!;
}
export function roomWindow(room: Sitting, zone: string) {
  const start = instant(room.opens, zone),
    end = instant(room.lastStart, zone),
    close = room.close ? instant(room.close, zone) : null;
  if (end <= start || (close !== null && close < end)) throw Error("Check entry and closing times");
  return { start, end, close };
}
export function software(policy: AssignmentPolicySnapshot) {
  return [
    policy.secureBrowserRequired
      ? policy.secureBrowserProviderHint || "Safe Exam Browser"
      : "Web browser",
    policy.proctoringProvider,
  ]
    .filter(Boolean)
    .join(" · ");
}
export function personalWindow(
  room: Sitting,
  zone: string,
  window: ReturnType<typeof roomWindow>,
  base: AssignmentPolicySnapshot,
  override: AssignmentLearnerOverrideRecord | null,
  snapshot: EffectiveAccommodationSnapshot,
): StudentSitting {
  const policy = applyAssignmentLearnerPolicyOverrides(base, override?.policyOverrides ?? {});
  const { effectiveTimeLimitSeconds: seconds } = resolveAccommodationTimingEvidence({
    baseTimeLimitSeconds: policy.timeLimitSeconds,
    policyAdditionalTimeSeconds: override?.policyOverrides.additionalTimeSeconds,
    accommodations: snapshot.accommodations,
  });
  const start = Math.max(
    window.start,
    policy.availableFrom ? Date.parse(policy.availableFrom) : -Infinity,
  );
  const end = Math.min(
    window.end,
    policy.availableUntil ? Date.parse(policy.availableUntil) : Infinity,
  );
  if (end <= start)
    throw Error(
      "Entry falls outside the assignment window. Adjust the entry window or learner override.",
    );
  if (window.close !== null && (seconds === null || start + seconds * 1000 > window.close))
    throw Error("Full time does not fit. Move this student or extend the room closing time.");
  const latest =
    window.close === null || seconds === null ? end : Math.min(end, window.close - seconds * 1000);
  if (latest <= start) throw Error("Allow time to enter before the full duration and fixed close.");
  return {
    name: room.name,
    mode: room.mode,
    instructions: room.instructions,
    zone,
    opens: new Date(start).toISOString(),
    lastStart: new Date(latest).toISOString(),
    close: window.close === null ? null : new Date(window.close).toISOString(),
    seconds,
    software: software(policy),
  };
}
