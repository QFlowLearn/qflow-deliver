import { describe, expect, it } from "vitest";
import { supportMetrics, type SupportCase } from "@harbor/attempt-protocol";

const time = (minute: number) => new Date(Date.UTC(2026, 4, 8, 9, minute)).toISOString();
const ticket: SupportCase = {
  id: "B12",
  room: "B12",
  learner: "L",
  school: "S",
  assignment: "A",
  attempt: null,
  incident: null,
  team: "Support",
  owner: null,
  opened: time(1),
  updated: time(11),
  handoff: null,
  waiting: null,
  symptom: "Cannot start",
  urgency: "Blocked start",
  resolved: time(11),
};
const event = (kind: string, min: number) => ({ kind, at: time(min), actor: "A", detail: "" });
describe("support elapsed times", () => {
  it("counts only a human reply and measures resolution from receipt", () => {
    const intake = [event("Request", 1), event("Accepted", 2), event("Private note", 3)];
    expect(supportMetrics({ ...ticket, resolved: null }, intake, time(4))).toMatchObject({
      first: null,
      resolution: null,
      blocked: 180000,
    });
    expect(
      supportMetrics(ticket, [...intake, event("Reply", 4), event("Resolved", 11)], time(50)),
    ).toEqual({ first: 180000, resolution: 600000, blocked: 600000, reopened: 0, handoff: 0 });
  });
  it("stops blocked time when work resumes while the conversation stays open", () => {
    const events = [
      event("Blocked", 1),
      event("Blocked", 2),
      event("Unblocked", 4),
      event("Reply", 8),
      event("Resolved", 11),
    ];
    expect(supportMetrics({ ...ticket, urgency: "Routine" }, events, time(20))).toMatchObject({
      blocked: 180000,
      resolution: 600000,
      first: 420000,
    });
  });
  it("excludes closed intervals and accumulates accepted and outstanding handoffs", () => {
    const events = [
      event("Handoff", 2),
      event("Accepted", 3),
      event("Reply", 4),
      event("Resolved", 11),
      event("Reopened", 30),
      event("Handoff", 32),
    ];
    expect(supportMetrics({ ...ticket, resolved: null }, events, time(35))).toMatchObject({
      first: 180000,
      resolution: null,
      blocked: 900000,
      reopened: 1,
      handoff: 240000,
    });
    expect(
      supportMetrics({ ...ticket, urgency: "Routine", resolved: null }, events, time(35)).blocked,
    ).toBe(0);
  });
});
