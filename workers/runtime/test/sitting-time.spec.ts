import { describe, it, expect } from "vitest";
import { instant, roomWindow, personalWindow } from "../src/scheduling/time";
import { allowedAt } from "../src/scheduling/store";
import { checkPlan } from "../src/scheduling/check";
import {
  createEmptyAttemptPolicyState,
  type Sitting,
  type AssignmentPolicySnapshot,
  type EffectiveAccommodationSnapshot,
} from "@harbor/attempt-protocol";

const room: Sitting = {
  name: "Hall",
  capacity: 180,
  instructions: "North entrance",
  mode: "on-site",
  learners: ["sam"],
  supervisors: [],
  opens: "2027-01-07T09:00",
  lastStart: "2027-01-07T09:30",
  close: "2027-01-07T11:15",
};
const zone = "America/New_York";
const base: AssignmentPolicySnapshot = {
  availableFrom: null,
  availableUntil: null,
  reportingTimezone: zone,
  maxAttempts: 1,
  timeLimitSeconds: 7200,
  gracePeriodSeconds: 0,
  navigationMode: "free",
  standaloneAllowed: true,
  iframeAllowed: false,
  allowedEmbedOrigins: [],
  secureBrowserRequired: false,
  secureBrowserProviderHint: null,
  proctoringProvider: null,
};
const snapshot: EffectiveAccommodationSnapshot = {
  profileIds: [],
  shellTools: {},
  source: { learnerProfileAssignmentIds: [], assignmentOverrideId: null },
  accommodations: createEmptyAttemptPolicyState().accommodations,
};
describe("local sitting times", () => {
  it("crosses UTC midnight, including a fractional offset", () => {
    expect(new Date(instant("2027-01-07T00:15", "Asia/Kathmandu")).toISOString()).toBe(
      "2027-01-06T18:30:00.000Z",
    );
    expect(new Date(instant("2027-07-07T23:45", zone)).toISOString()).toBe(
      "2027-07-08T03:45:00.000Z",
    );
  });
  it("requires an actual unique minute during both DST transitions", () => {
    expect(() => instant("2027-03-14T02:30", zone)).toThrow();
    expect(() => instant("2027-11-07T01:30", zone)).toThrow();
    expect(() => instant("2027-02-29T12:00", zone)).toThrow();
    expect(() => instant("2027-01-07T09:00", "Not/AZone")).toThrow();
  });
  it("limits admission, never duration, for late arrivals and time accommodations", () => {
    const seat = personalWindow(room, zone, roomWindow(room, zone), base, null, snapshot);
    expect(seat.seconds).toBe(7200);
    expect(allowedAt(seat, Date.parse("2027-01-07T14:15Z"))).toBe(true);
    expect(allowedAt(seat, Date.parse("2027-01-07T14:15:01Z"))).toBe(false);
    const adjusted: EffectiveAccommodationSnapshot = {
      ...snapshot,
      accommodations: {
        ...snapshot.accommodations,
        additionalTestingTime: { mode: "time-multiplier", multiplier: 1.5 },
      },
    };
    expect(() => personalWindow(room, zone, roomWindow(room, zone), base, null, adjusted)).toThrow(
      /Full time/,
    );
    const longer = { ...room, close: "2027-01-07T12:15" };
    expect(
      personalWindow(longer, zone, roomWindow(longer, zone), base, null, adjusted),
    ).toMatchObject({ seconds: 10800, lastStart: "2027-01-07T14:15:00.000Z" });
    expect(() =>
      personalWindow(
        room,
        zone,
        roomWindow(room, zone),
        { ...base, timeLimitSeconds: null },
        null,
        snapshot,
      ),
    ).toThrow(/Full time/);
  });
  it("distinguishes blocking assignment issues from staffing warnings", () => {
    const { issues } = checkPlan(
      {
        zone,
        rooms: [room, { ...room, learners: ["sam", "foreign"], capacity: 1 }],
        originalId: "",
        gradePolicy: "",
      },
      new Set(["sam", "pat"]),
      new Set(),
    );
    expect(issues.filter((i) => i.warning)).toHaveLength(2);
    expect(issues.filter((i) => !i.warning)).toHaveLength(5);
    expect(issues).toContainEqual(
      expect.objectContaining({ learner: "pat", message: expect.stringMatching(/Assign/) }),
    );
  });
});
