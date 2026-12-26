import type { CampusPolicy, TimingPreview } from "@harbor/attempt-protocol";
import { resolveAccommodationTimingEvidence } from "@harbor/attempt-protocol";
import { readAssignment } from "../routes/assignments";
import { profilesForSitting } from "../accommodations/profiles";
import {
  readOverridesByLearner,
  readTargetedLearners,
} from "../routes/instructor/services/roster-data";
import { applyAssignmentLearnerPolicyOverrides } from "../routes/instructor/services/policy-overrides";
import { schedule } from "../scheduling/store";

export type AppliedDefaults = {
  minutes: number | null;
  source: string;
  readiness: boolean;
  readinessSource: string;
  conflict: string;
};
export async function defaults(db: D1Database, id: string): Promise<AppliedDefaults | undefined> {
  const rows = (
    await db
      .prepare(`SELECT o.tenant,o.id course,o.name title,o.parent school,o.period,c.id cohort,c.parent program
 FROM institution_exams e JOIN institution_units o ON o.id=e.course
 JOIN institution_courses l ON l.course=o.id JOIN institution_units c ON c.id=l.cohort WHERE e.assignment=?`)
      .bind(id)
      .all<{
        tenant: string;
        course: string;
        title: string;
        school: string;
        period: string;
        cohort: string;
        program: string;
      }>()
  ).results;
  if (!rows.length) return;
  const rules = (
    await db
      .prepare(
        "SELECT p.*,coalesce(u.name,'Campus') name FROM institution_policies p LEFT JOIN institution_units u ON u.id=p.scope WHERE p.tenant=?",
      )
      .bind(rows[0].tenant)
      .all<CampusPolicy & { name: string }>()
  ).results;
  const paths = rows.map((row) =>
    [row.course, row.cohort, row.program, row.period, row.school, "campus"].flatMap((scope) =>
      rules.filter((r) => r.scope === scope),
    ),
  );
  const limits = paths.map((path) => path.find((p) => p.minutes !== null));
  const required = paths.flat().filter((r) => r.readiness === 1);
  const contradiction = paths.some((path) =>
    path.some((p, n) => p.readiness === 0 && path.slice(n + 1).some((x) => x.readiness === 1)),
  );
  return {
    minutes: limits[0]?.minutes ?? null,
    source: [...new Set(limits.map((x) => x?.name ?? "Assignment"))].join(", "),
    readiness: !!required.length,
    readinessSource: [...new Set(required.map((r) => r.name))].join(", "),
    conflict: contradiction
      ? "Required readiness cannot be disabled."
      : new Set(limits.map((x) => x?.minutes)).size > 1
        ? "Cohort time limits disagree. Set a course limit before publication."
        : "",
  };
}
export async function timing(db: D1Database, tenant: string, id: string): Promise<TimingPreview> {
  const assignment = await readAssignment(db, id);
  const rule = await defaults(db, id);
  const { live } = await schedule(db, id);
  const base = { ...assignment.policySnapshot };
  if (rule?.minutes) base.timeLimitSeconds = rule.minutes * 60;
  const people = await readTargetedLearners(db, id);
  const ids = people.filter((p) => p.tenant_id === tenant).map((p) => p.learner_id);
  const overrides = await readOverridesByLearner(db, id, ids);
  const starts = new Map<string, string[]>();
  const now = new Date().toISOString();
  for (const person of ids) {
    const start =
      live?.seats[person]?.opens ??
      (base.availableFrom && base.availableFrom > now ? base.availableFrom : now);
    const group = starts.get(start) ?? [];
    group.push(person);
    starts.set(start, group);
  }
  const results: TimingPreview["people"] = [];
  const names = new Map(people.map((p) => [p.learner_id, p.display_name]));
  for (const [at, group] of starts) {
    const profiles = await profilesForSitting(db, tenant, group, at);
    for (const learner of group) {
      const override = overrides.get(learner) ?? null;
      const profile = profiles(learner, override);
      const policy = applyAssignmentLearnerPolicyOverrides(base, override?.policyOverrides ?? {});
      const effective = resolveAccommodationTimingEvidence({
        baseTimeLimitSeconds: policy.timeLimitSeconds,
        policyAdditionalTimeSeconds: override?.policyOverrides.additionalTimeSeconds,
        accommodations: profile.accommodations,
      }).effectiveTimeLimitSeconds;
      const extra = profile.accommodations.additionalTestingTime;
      results.push({
        name: names.get(learner)!,
        original: live?.seats[learner]?.seconds ?? null,
        effective,
        source: [
          rule?.source ?? "Assignment",
          override ? "Individual override" : "",
          profile.profileIds.length ? "Accommodation profile" : "",
          extra?.mode === "time-multiplier" ? extra.multiplier + "× time" : "",
        ]
          .filter(Boolean)
          .join(" · "),
      });
    }
  }
  return {
    exam: assignment.title,
    source:
      (rule?.source ?? "Assignment") +
      (rule?.readiness ? " · readiness required by " + rule.readinessSource : ""),
    minutes: base.timeLimitSeconds === null ? null : base.timeLimitSeconds / 60,
    readiness: !!rule?.readiness,
    conflict: rule?.conflict ?? "",
    published: !!live,
    republish:
      !!live &&
      (!!rule?.readiness !== !!live.defaults?.readiness ||
        results.some((x) => x.original !== x.effective) ||
        !!rule?.conflict),
    people: results,
  };
}
