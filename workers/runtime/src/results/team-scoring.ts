import type { TeamMember, TeamReport, TeamGrade, TeamTry } from "@harbor/attempt-protocol";
import type { Policy } from "./team-policy";
import { LaunchRequestError } from "../launch/create-preview-attempt";
export function requireTeam(value: unknown, message: string): asserts value {
  if (!value) throw new LaunchRequestError(409, message);
}
export type Evidence = {
  learner: string;
  name: string;
  state: string;
  adjustments: string;
  attempt: string | null;
  scores: Record<string, { score: number; max: number; choice: string | null }>;
};
export type Correction = { item: string; action: string; choice: string | null };
export type Group = { team: string; tries: TeamTry[]; submitted: boolean };
export function commitChoice(
  p: Policy,
  group: Group,
  item: string,
  choice: string,
  actor: string,
  at: string,
): TeamTry {
  const question = p.questions.find((q) => q.id === item);
  requireTeam(
    !group.submitted && question?.choices.some((c) => c.id === choice),
    "Select an available answer.",
  );
  const prior = group.tries.filter((t) => t.item === item);
  requireTeam(
    prior.length < p.credit.length && !prior.some((t) => t.earned > 0 || t.choice === choice),
    "That answer is already committed or the question is closed.",
  );
  return { item, choice, actor, at, earned: question!.key === choice ? p.credit[prior.length] : 0 };
}
export function roster(input: unknown, people: Evidence[]): TeamMember[] {
  requireTeam(
    Array.isArray(input) && input.length === people.length && people.length,
    "Assign every learner once.",
  );
  const ids = new Set(people.map((p) => p.learner));
  const members = input.map((m): TeamMember => {
    requireTeam(
      m &&
        ids.delete(m.learner) &&
        typeof m.team === "string" &&
        m.team.trim() &&
        m.team.length <= 60 &&
        typeof m.recorder === "boolean" &&
        ["present", "absent", "excused", "makeup"].includes(m.participation),
      "Check missing or duplicate team memberships.",
    );
    requireTeam(
      typeof m.reason === "string" &&
        m.reason.length <= 300 &&
        (m.participation === "present" || m.reason.trim()),
      "Record the reason for each absence or exception.",
    );
    return {
      learner: m.learner,
      team: m.team.trim(),
      recorder: m.recorder,
      participation: m.participation,
      reason: m.reason.trim(),
    };
  });
  for (const name of new Set(members.map((m) => m.team))) {
    const recorders = members.filter((m) => m.team === name && m.recorder);
    requireTeam(
      recorders.length === 1 && recorders[0].participation === "present",
      "Choose one participating recorder per team.",
    );
  }
  return members;
}
export function teamReport(
  policy: Policy,
  members: TeamMember[],
  groups: Group[],
  people: Evidence[],
  changes: Correction[],
): TeamReport {
  const conflicts: string[] = [];
  let sharedMax = 0;
  const byLearner = new Map(people.map((p) => [p.learner, p]));
  const teams = groups.map((g) => ({ ...g, points: 0 }));
  const questions = policy.questions.map(({ id, key }, index) => {
    const amendment = changes.find((c) => c.item === id);
    const excluded = amendment?.action === "exclude-from-score",
      full = amendment?.action === "award-full-credit";
    const correct = (id: string) =>
      amendment?.action === "set-correct-response"
        ? id === amendment.choice
        : id === key ||
          (amendment?.action === "accept-additional-response" && id === amendment.choice);
    if (!excluded) sharedMax += policy.credit[0];
    const choices = members
      .filter((m) => m.participation === "present")
      .map((m) => ({ team: m.team, answer: byLearner.get(m.learner)?.scores[id]?.choice }));
    let first = 0,
      solved = 0,
      improved = 0,
      disagreements = 0;
    for (const team of teams) {
      const tries = team.tries.filter((t) => t.item === id);
      const hit = tries.findIndex((t) => correct(t.choice));
      if (
        tries.length &&
        choices.some((c) => c.team === team.team && c.answer && c.answer !== tries[0].choice)
      )
        disagreements++;
      if (hit >= 0)
        improved += choices.filter(
          (c) => c.team === team.team && (!c.answer || !correct(c.answer)),
        ).length;
      if (hit === 0) first++;
      if (hit >= 0) solved++;
      if (!excluded) {
        team.points += full ? policy.credit[0] : hit < 0 ? 0 : policy.credit[hit];
        if (!full && tries.some((t) => t.earned > 0 !== correct(t.choice)))
          conflicts.push(team.team + " · Q" + (index + 1));
      }
    }
    return {
      item: id,
      individual: choices.filter((c) => c.answer && correct(c.answer)).length,
      first,
      solved,
      disagreements,
      improved,
    };
  });
  const grades = members.map((m): TeamGrade => {
    const person = byLearner.get(m.learner),
      team = teams.find((t) => t.team === m.team);
    const scores = Object.values(person?.scores ?? {});
    const privateMax = scores.reduce((s, r) => s + r.max, 0);
    const privateScore =
      person?.state === "Submitted" && privateMax ? scores.reduce((s, r) => s + r.score, 0) : null;
    const shared =
      m.participation === "present" && team?.submitted && sharedMax ? team.points : null;
    const weight = policy.individual;
    const combined =
      weight !== null && privateScore !== null && shared !== null
        ? Math.round(
            (100 * (privateScore * weight * sharedMax + shared * (100 - weight) * privateMax)) /
              (privateMax * sharedMax),
          ) / 100
        : null;
    const status =
      m.participation === "excused"
        ? "Excused"
        : m.participation === "makeup"
          ? "Makeup"
          : shared === null || privateScore === null
            ? "Pending"
            : "Ready";
    return {
      learner: m.learner,
      team: m.team,
      privateScore,
      privateMax,
      shared,
      sharedMax,
      combined,
      status,
      reason: m.reason,
    };
  });
  return { grades, teams, questions, conflicts };
}
