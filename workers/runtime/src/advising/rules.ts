import {
  describeRule,
  type Observation,
  type Rule,
  type StudentCase,
  type Reason,
} from "@harbor/attempt-protocol";
import { sum as decimalSum } from "../results/standard";
import { LaunchRequestError } from "../launch/create-preview-attempt";

import { campusDay } from "./released";
function invalid(): never {
  throw new LaunchRequestError(400, "Check the rule, observation window and evidence minimum.");
}
function integer(n: unknown, max: number) {
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > max) invalid();
  return n;
}
export function parseRule(input: unknown, skills: Map<string, string>): Rule {
  if (!input || typeof input !== "object") invalid();
  const { kind, days, count, minimum, missing, competency, threshold } = input as Rule;
  const window = integer(days, 3650);
  if (kind === "Overdue")
    return {
      kind,
      days: window,
      count: 1,
      minimum: 1,
      missing: "Skip",
      competency: "",
      threshold: 0,
    };
  if ((kind !== "Standard" && kind !== "Competency") || (missing !== "Skip" && missing !== "Break"))
    invalid();
  if (kind === "Competency" && !skills.has(competency)) invalid();
  return {
    kind,
    days: window,
    count: integer(count, 100),
    minimum: integer(minimum, 10000),
    missing,
    competency: kind === "Competency" ? competency : "",
    threshold: kind === "Competency" ? integer(threshold, 100) : 0,
  };
}
export function match(
  student: StudentCase,
  rule: Rule,
  skills: Map<string, string>,
  today: string,
): Reason[] {
  const description = describeRule(rule, skills.get(rule.competency) ?? rule.competency);
  const midnight = Date.parse(today.slice(0, 10));
  if (rule.kind === "Overdue")
    return student.plans
      .filter((p) => {
        if (p.verified || (p.exam && p.exam.group !== "Open")) return false;
        const day = p.exam ? Date.parse(campusDay(p.exam.zone, today)) : midnight;
        return day - Date.parse(p.due) >= rule.days * 86400000;
      })
      .map((plan) => ({ rule, description, plan, evidence: [] }));
  const streak: Observation[] = [];
  for (const point of student.timeline) {
    const day = Date.parse(point.date.slice(0, 10));
    if (
      day > midnight ||
      day < midnight - (rule.days - 1) * 86400000 ||
      point.status === "Superseded" ||
      point.status === "Excluded"
    )
      continue;
    const skill = rule.kind === "Competency";
    const p = skill ? point.skills[rule.competency] : point.total;
    if (
      point.status !== "Released" ||
      !p ||
      p.items < rule.minimum ||
      (!skill && (!point.decision || point.decision.state === "Pending"))
    ) {
      if (rule.missing === "Break") streak.length = 0;
      continue;
    }
    const below = skill
      ? p.earned < Number(decimalSum([p.possible], String(rule.threshold)))
      : point.decision?.state === "Below";
    if (below) streak.push(point);
    else streak.length = 0;
  }
  return streak.length >= rule.count
    ? [{ rule, description, evidence: streak.slice(-rule.count) }]
    : [];
}
