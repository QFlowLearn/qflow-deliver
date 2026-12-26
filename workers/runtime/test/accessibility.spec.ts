import { expect, it } from "vitest";
import {
  createEmptyAttemptPolicyState,
  planTargets,
  resolveAccommodationTimingEvidence,
  type WatchRow,
} from "@harbor/attempt-protocol";
import {
  applyAttemptPolicyCommand,
  buildTimingState,
} from "../src/attempts/attempt-policy-service";
import { renderTimingState } from "../src/attempts/attempt-timing";

it("keeps an accommodated deadline running through a six-minute outage and agrees with the room extension", () => {
  const at = (time: string) => "2026-05-01T" + time + ":00.000Z";
  const policy = createEmptyAttemptPolicyState();
  const deliveryPolicy = {
    launchMode: "preview",
    navigationMode: "linear",
    maxAttempts: 1,
    timeLimitSeconds: 5400,
    gracePeriodSeconds: 0,
  } as const;
  const access = resolveAccommodationTimingEvidence({
    baseTimeLimitSeconds: deliveryPolicy.timeLimitSeconds,
    accommodations: {
      rendererPnp: {},
      sessionControl: {},
      additionalTestingTime: {
        mode: "time-multiplier",
        multiplier: 1.5,
        allocationPolicy: "whole-assessment",
      },
    },
  });
  expect(access.effectiveTimeLimitSeconds).toBe(8100);
  policy.timing.additionalTimeSeconds = access.additionalTimeSeconds;
  const timing = buildTimingState(at("09:00"), deliveryPolicy, policy);
  expect(timing.softCloseAt).toBe(at("11:15"));
  expect(renderTimingState(timing, at("09:40")).remainingTimeSeconds).toBe(5700);
  expect(renderTimingState(timing, at("09:46")).remainingTimeSeconds).toBe(5340);
  const seat: WatchRow = {
    id: "a",
    room: "Lab",
    name: "Student",
    attempt: "attempt",
    started: at("09:00"),
    attendance: "Active",
    mark: null,
    seen: at("09:46"),
    pending: 0,
    submitting: false,
    flags: [],
    live: {
      status: "active",
      deadline: timing.softCloseAt ?? null,
      paused: null,
      saved: at("09:46"),
      receipt: null,
      revision: 0,
    },
  };
  const issuedAt = at("10:05");
  const [target] = planTargets(
    [seat],
    {
      action: "Extend",
      room: "Lab",
      learner: "a",
      reason: "Interruption",
      minutes: 5,
      message: "",
      code: "",
    },
    Date.parse(issuedAt),
  );
  const revised = applyAttemptPolicyCommand(
    {
      attemptId: "attempt",
      attemptStatus: "active",
      timing,
      policy,
      deliveryPolicy,
      scopedTiming: { policyVersion: 0, scopes: [] },
    },
    {
      type: "extend-time",
      commandId: "extend-stats",
      actor: { role: "operator", actorId: "operator", displayName: "Staff" },
      reason: "Interruption",
      issuedAt,
      effectiveAt: issuedAt,
      additionalTimeSeconds: 300,
    },
  );
  expect(target.deadline).toBe(at("11:20"));
  expect(revised.timing.softCloseAt).toBe(target.deadline);
  expect(renderTimingState(revised.timing, issuedAt).remainingTimeSeconds).toBe(4500);
});
