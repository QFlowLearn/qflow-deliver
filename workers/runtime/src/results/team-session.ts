import type { TeamMember, TeamReport, TeamTry, TeamDashboard } from "@harbor/attempt-protocol";
import { readTargetedLearners } from "../routes/instructor/services/roster-data";
import { activeTeamChanges, readTeamPolicy, type Policy } from "./team-policy";
import { selectedChoice } from "./score-amendment-options";
import {
  commitChoice,
  requireTeam,
  roster,
  teamReport,
  type Correction,
  type Evidence,
  type Group,
} from "./team-scoring";

type Event = { actor: string; at: string; kind: string; payload: string };
type Session = {
  open: boolean;
  members: TeamMember[];
  groups: Group[];
  releases: TeamDashboard["releases"];
  audit: TeamDashboard["audit"];
};
export async function session(db: D1Database, id: string, policy: Policy) {
  const events = await db
    .prepare(
      "SELECT actor,recorded_at at_time,kind,payload FROM team_activity_events WHERE assignment_id=? AND edition=? ORDER BY id",
    )
    .bind(id, policy.edition)
    .all<Omit<Event, "at"> & { at_time: string }>();
  const s: Session = { open: false, members: [], groups: [], releases: [], audit: [] };
  for (const { actor, at_time: at, kind, payload } of events.results) {
    const change = JSON.parse(payload) as {
      members: TeamMember[];
      team: string;
      attempt: TeamTry;
      reason: string;
      report: TeamReport;
    };
    if (kind === "open") s.open = true;
    if (kind === "roster" || kind === "transfer" || kind === "eligibility") {
      s.members = change.members;
      if (!s.open)
        s.groups = Array.from(new Set(s.members.map((m) => m.team)), (team) => ({
          team,
          tries: [],
          submitted: false,
        }));
    }
    if (kind === "try") s.groups.find((g) => g.team === change.team)!.tries.push(change.attempt);
    if (kind === "submit") s.groups.find((g) => g.team === change.team)!.submitted = true;
    if (kind === "release") s.releases.push({ at, report: change.report, reason: change.reason });
    s.audit.push({ actor, at, kind, reason: change.reason ?? change.team ?? "" });
  }
  return s;
}
async function append(
  db: D1Database,
  id: string,
  p: Policy,
  actor: string,
  kind: string,
  data: object,
) {
  await db
    .prepare(
      "INSERT INTO team_activity_events(assignment_id,edition,actor,kind,payload,recorded_at) VALUES(?,?,?,?,?,?)",
    )
    .bind(id, p.edition, actor, kind, JSON.stringify(data), new Date().toISOString())
    .run();
}
async function evidence(db: D1Database, id: string, tenant: string, p: Policy) {
  const people = (await readTargetedLearners(db, id)).filter((m) => m.tenant_id === tenant);
  const rows = await db
    .prepare(`SELECT e.actor_id learner,e.id attempt,r.status,i.item_id item,i.score,i.max_score maximum,i.answered,i.response_variables_json
 FROM attempt_entries e JOIN assignments a ON a.id=e.assignment_id AND a.assessment_version_id=e.assessment_version_id
 LEFT JOIN attempt_results r ON r.attempt_id=e.id AND r.summary_source='authoritative-qti-snapshot'
 LEFT JOIN attempt_result_items i ON i.attempt_result_id=r.id
 WHERE e.assignment_id=? AND e.actor_kind='student-learner' ORDER BY e.created_at DESC`)
    .bind(id)
    .all<{
      learner: string;
      attempt: string;
      item: string;
      status: string;
      score: number;
      maximum: number;
      answered: number;
      response_variables_json: string;
    }>();
  const overrides = (
    await db
      .prepare(
        "SELECT learner_id,accommodations_json,policy_overrides_json FROM assignment_learner_overrides WHERE assignment_id=?",
      )
      .bind(id)
      .all<{ learner_id: string; accommodations_json: string; policy_overrides_json: string }>()
  ).results;
  return people.map(({ learner_id: learner, display_name: name }): Evidence => {
    const own = rows.results.filter((r) => r.learner === learner),
      attempt = own[0]?.attempt ?? null;
    const scored = own.filter(
      (r) =>
        r.attempt === attempt &&
        ["complete", "rescored"].includes(r.status) &&
        r.item &&
        r.score !== null,
    );
    const complete =
      scored.length === p.questions.length &&
      own.every((r) => r.status === "complete" || r.status === "rescored");
    const override = overrides.find((r) => r.learner_id === learner);
    const time = JSON.parse(override?.accommodations_json || "null")?.additionalTestingTime;
    const limits = JSON.parse(override?.policy_overrides_json || "null");
    const seconds = limits?.timeLimitSeconds;
    const adjustments = [
      seconds ? seconds + " seconds" : "",
      limits?.additionalTimeSeconds ? "+" + limits.additionalTimeSeconds / 60 + " min" : "",
      time?.mode === "fixed-minutes"
        ? "+" + time.fixedMinutes + " min"
        : time?.mode === "time-multiplier"
          ? time.multiplier + "× time"
          : time?.mode === "unlimited"
            ? "Unlimited time"
            : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return {
      learner,
      name,
      state: complete ? "Submitted" : attempt ? "In progress" : "Not started",
      attempt,
      adjustments,
      scores: Object.fromEntries(
        scored.map((r) => [r.item, { score: r.score, max: r.maximum, choice: selectedChoice(r) }]),
      ),
    };
  });
}
export async function instructorTeams(
  db: D1Database,
  id: string,
  tenant: string,
  actor: string,
  body?: Record<string, unknown>,
): Promise<TeamDashboard | null> {
  const assignment = await db
    .prepare("SELECT assessment_version_id version FROM assignments WHERE id=?")
    .bind(id)
    .first<{ version: string }>();
  const p = assignment && (await readTeamPolicy(db, assignment.version));
  if (!p) {
    requireTeam(!body, "This exam has no approved team phase.");
    return null;
  }
  const s = await session(db, id, p),
    people = await evidence(db, id, tenant, p);
  const changes = await activeTeamChanges(db, id);
  const report = teamReport(p, s.members, s.groups, people, changes);
  if (body) {
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
    switch (body.action) {
      case "roster": {
        requireTeam(!s.open, "Team membership is locked.");
        const members = roster(body.members, people);
        await append(db, id, p, actor, "roster", { members });
        break;
      }
      case "open": {
        requireTeam(
          !s.open && !changes.length,
          "Use the original approved edition for discussion.",
        );
        const members = roster(s.members, people);
        requireTeam(
          people.every(
            (r) =>
              r.state === "Submitted" ||
              (!r.attempt &&
                members.find((m) => m.learner === r.learner)?.participation !== "present"),
          ),
          "Wait for individual submissions, including extended time.",
        );
        await append(db, id, p, actor, "open", {});
        break;
      }
      case "eligibility":
      case "transfer": {
        const target = s.members.find((m) => m.learner === body.learner);
        requireTeam(s.open && target && reason, "Select a member and record a reason.");
        if (body.action === "transfer") {
          requireTeam(
            target.participation === "present" &&
              !s.groups.find((g) => g.team === target.team)?.submitted,
            "Choose a participating member before submission.",
          );
          for (const m of s.members) if (m.team === target.team) m.recorder = m === target;
        } else {
          requireTeam(
            target.participation === "absent" &&
              (body.decision === "excused" || body.decision === "makeup"),
            "Resolve a pending absence.",
          );
          target.participation = body.decision;
          target.reason = reason;
        }
        await append(db, id, p, actor, body.action, {
          members: s.members,
          reason: target.team + " · " + target.learner + " · " + reason,
        });
        break;
      }
      case "release":
        requireTeam(s.open && s.groups.every((g) => g.submitted), "Wait for every team to submit.");
        requireTeam(
          !report.conflicts.length || (body.acceptReplay === true && reason),
          "Earlier feedback changed the available tries. Review and confirm the replay or revise the correction.",
        );
        requireTeam(!s.releases.length || reason, "Explain the revised release.");
        await append(db, id, p, actor, "release", { report, reason, changes });
        break;
      default:
        requireTeam(false, "Unknown instructor action.");
    }
    return instructorTeams(db, id, tenant, actor);
  }
  const { questions: _, ...rules } = p;
  return {
    rules,
    open: s.open,
    report,
    releases: s.releases,
    audit: s.audit,
    members: people.map(({ learner, name, state, adjustments }) => ({
      learner,
      name,
      state,
      adjustments,
      team: "",
      recorder: false,
      participation: "present",
      reason: "",
      ...s.members.find((m) => m.learner === learner),
    })),
  };
}
export async function teamCommand(
  db: D1Database,
  id: string,
  p: Policy,
  actor: string,
  body?: Record<string, unknown>,
) {
  const state = await session(db, id, p);
  const member = state.members.find((m) => m.learner === actor);
  if (!state.open || member?.participation !== "present") {
    requireTeam(!body, "Discussion is unavailable.");
    return null;
  }
  const group = state.groups.find((g) => g.team === member.team)!;
  if (body) {
    requireTeam(
      member.recorder && !group.submitted && body.confirmed === true,
      "Only the current recorder may confirm a team answer.",
    );
    if (body.action === "submit") await append(db, id, p, actor, "submit", { team: group.team });
    else {
      requireTeam(
        body.action === "try" && typeof body.item === "string" && typeof body.choice === "string",
        "Select an answer.",
      );
      const attempt = commitChoice(
        p,
        group,
        body.item,
        body.choice,
        actor,
        new Date().toISOString(),
      );
      await append(db, id, p, actor, "try", { team: group.team, attempt });
    }
    return teamCommand(db, id, p, actor);
  }
  const grade = state.releases.at(-1)?.report.grades.find((g) => g.learner === actor);
  return {
    team: member.team,
    recorder: member.recorder,
    submitted: group.submitted,
    grade,
    questions: p.questions.map((q) => {
      const attempts = group.tries.filter((t) => t.item === q.id),
        won = attempts.some((t) => t.earned > 0);
      const remaining = p.credit.length - attempts.length;
      const closed = group.submitted || won || !remaining || attempts.length === q.choices.length;
      return {
        id: q.id,
        prompt: q.prompt,
        choices: q.choices,
        images: q.images,
        tries: attempts.map((t) => t.choice),
        closed,
        remaining: closed ? 0 : remaining,
        next: p.feedback && !closed ? p.credit[attempts.length] : null,
        correct: p.feedback && attempts.length ? won : null,
      };
    }),
  };
}

export async function teamImpact(
  db: D1Database,
  id: string,
  proposed: Correction[],
  projections: { attempt: string; total: number | null; max: number | null }[],
) {
  const row = await db
    .prepare(
      "SELECT a.assessment_version_id version,b.tenant_id tenant FROM assignments a JOIN assessments b ON b.id=a.assessment_id WHERE a.id=?",
    )
    .bind(id)
    .first<{ tenant: string; version: string }>();
  const p = row && (await readTeamPolicy(db, row.version));
  if (!p) return;
  const s = await session(db, id, p);
  requireTeam(
    s.open && s.groups.every((g) => g.submitted),
    "Finish team submissions before correcting the key.",
  );
  const people = await evidence(db, id, row.tenant, p);
  const rules = await activeTeamChanges(db, id);
  const before = teamReport(p, s.members, s.groups, people, rules);
  const projected = people.map((person) => {
    const row = projections.find((v) => v.attempt === person.attempt);
    return row && row.total !== null && row.max !== null
      ? { ...person, scores: { total: { score: row.total, max: row.max, choice: null } } }
      : person;
  });
  const after = teamReport(p, s.members, s.groups, projected, proposed);
  return {
    combined: after.grades.flatMap((grade, i) =>
      grade.combined !== before.grades[i].combined
        ? [
            {
              name:
                people.find((person) => person.learner === grade.learner)?.name ?? grade.learner,
              before: before.grades[i].combined,
              after: grade.combined,
            },
          ]
        : [],
    ),
    conflicts: after.conflicts,
    teams: after.teams.map((g, i) => ({
      team: g.team,
      before: before.teams[i].points,
      after: g.points,
    })),
  };
}
