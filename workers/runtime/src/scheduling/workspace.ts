import { defaults } from "../institution/policy";
import { connection, requirements } from "../proctor/provider";
import type {
  ExamSchedule,
  SchedulePerson,
  ScheduleWorkspace,
  StudentSitting,
} from "@harbor/attempt-protocol";
import { profilesForSitting } from "../accommodations/profiles";
import { LaunchRequestError } from "../launch/create-preview-attempt";
import { readAssignment } from "../routes/assignments";
import type { InstructorScopedAccess } from "../routes/instructor/scoped-access";
import {
  readOverridesByLearner,
  readTargetedLearners,
} from "../routes/instructor/services/roster-data";
import { readStandard } from "../results/standard";
import { checkPlan } from "./check";
import { personalWindow, software } from "./time";
import { schedule, type Publication } from "./store";

async function attendance(db: D1Database, id: string) {
  const { results } = await db
    .prepare(`SELECT a.actor_id AS learner, a.assignment_id AS exam,
 f.submitted_at AS submitted, r.status AS result,
 (SELECT status FROM lti_outcome_deliveries WHERE attempt_id=a.id ORDER BY updated_at DESC LIMIT 1) AS delivery
 FROM attempt_entries a LEFT JOIN result_finalizations f ON f.attempt_id=a.id
 LEFT JOIN attempt_results r ON r.attempt_id=a.id
 WHERE a.actor_kind='student-learner' AND (a.assignment_id=? OR a.assignment_id IN (SELECT assignment_id FROM exam_schedules WHERE original_id=?))
 ORDER BY a.created_at`)
    .bind(id, id)
    .all<{
      learner: string;
      exam: string;
      submitted: string | null;
      result: string | null;
      delivery: string | null;
    }>();
  return new Map(results.map((row) => [row.learner, row]));
}
async function makeupChecks(
  scope: InstructorScopedAccess,
  id: string,
  version: string,
  plan: ExamSchedule,
  people: SchedulePerson[],
  issues: ScheduleWorkspace["issues"],
) {
  if (!plan.originalId) return;
  await scope.requireAssignment(plan.originalId);
  const { live } = await schedule(scope.db, plan.originalId);
  if (
    !live ||
    live.plan.originalId ||
    plan.originalId === id ||
    live.version === version ||
    plan.gradePolicy !== "absence-only"
  ) {
    issues.push({
      message:
        "Select a different published original exam and confirm the absence-only grade policy.",
    });
    return;
  }
  const original = await readAssignment(scope.db, plan.originalId);
  const entries = await attendance(scope.db, plan.originalId);
  const allocated = await scope.db
    .prepare(
      `SELECT seat.key AS learner FROM exam_schedules s,json_each(s.published,'$.seats') seat WHERE original_id=? AND assignment_id<>?`,
    )
    .bind(plan.originalId, id)
    .all<{ learner: string }>();
  const taken = new Set(allocated.results.map((row) => row.learner));
  for (const p of people) {
    const seat = live.seats[p.id],
      entry = entries.get(p.id);
    if (
      !seat ||
      taken.has(p.id) ||
      (entry && entry.exam !== id) ||
      (original.status !== "closed" && Date.parse(seat.lastStart) >= Date.now())
    )
      issues.push({
        learner: p.id,
        message:
          "Only absent students with a closed entry window, no attempt and no other makeup qualify.",
      });
  }
}

export async function workspace(
  scope: InstructorScopedAccess,
  id: string,
  actor: string,
  action: "read" | "preview" | "save" | "publish",
  input?: ExamSchedule,
): Promise<ScheduleWorkspace> {
  const { db, tenantId } = scope;
  const assignment = await readAssignment(db, id);
  const { draft, live } = await schedule(db, id);
  const proposed = await defaults(db, id);
  const applied = action === "read" && live && !draft ? live.defaults : proposed;
  const base = { ...assignment.policySnapshot };
  if (applied?.minutes) base.timeLimitSeconds = applied.minutes * 60;
  const version = assignment.assessmentVersionId;

  const plan = input ??
    draft ??
    live?.plan ?? { zone: base.reportingTimezone, rooms: [], originalId: "", gradePolicy: "" };
  const roster = await readTargetedLearners(db, id);
  if (roster.some((row) => row.tenant_id !== tenantId))
    throw new LaunchRequestError(403, "Invalid roster scope");
  const people: SchedulePerson[] = roster.map((r) => ({
    id: r.learner_id,
    name: r.display_name,
    sections: [],
    adjustments: [],
    attendance: "Not started",
  }));
  const byId = new Map(people.map((p) => [p.id, p]));
  const ids = [...byId.keys()];
  const memberships = await db
    .prepare(
      `SELECT m.learner_id,s.title,s.id FROM sections s JOIN section_memberships m ON s.id=m.section_id WHERE s.tenant_id=? AND m.status='active' AND m.learner_id IN (SELECT value FROM json_each(?))
 AND (NOT EXISTS(SELECT 1 FROM institution_exams WHERE assignment=?3)
 OR s.id IN (SELECT i.section FROM institution_sections i JOIN institution_exams e ON i.course=e.course WHERE e.assignment=?3))`,
    )
    .bind(tenantId, JSON.stringify(ids), id)
    .all<{ id: string; title: string; learner_id: string }>();
  const groups = new Map<string, string>();
  for (const m of memberships.results) {
    groups.set(m.id, m.title);
    byId.get(m.learner_id)?.sections.push(m.id);
  }
  const staff = await db
    .prepare(
      `SELECT DISTINCT g.learner_id AS id,l.display_name AS name FROM (SELECT learner_id,tenant_id,assignment_id,role,revoked_at,expires_at FROM staff_grants UNION ALL SELECT actor,tenant,assignment,role,revoked,expires FROM institution_exam_roles) g JOIN harbor_learners l ON l.id=g.learner_id WHERE g.tenant_id=? AND l.tenant_id=g.tenant_id AND g.assignment_id=? AND g.role='invigilator' AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR datetime(g.expires_at)>datetime('now'))`,
    )
    .bind(tenantId, id)
    .all<{ id: string; name: string }>();
  const { issues, windows } = checkPlan(
    plan,
    new Set(ids),
    new Set(staff.results.map((s) => s.id)),
  );
  const entries = await attendance(db, id);
  const overrides = await readOverridesByLearner(db, id, ids);
  const previous = live?.seats ?? {};
  const seats: Record<string, StudentSitting> = Object.create(null);
  if (proposed?.conflict) issues.push({ message: proposed.conflict });
  if (live && (live.plan.originalId !== plan.originalId || version !== live.version))
    issues.push({ message: "The published form and original exam link cannot change." });
  if (plan.originalId && assignment.ltiLinkages.length)
    issues.push({
      message: "Remove separate LMS links. Use the original grade column for an absence makeup.",
    });
  await makeupChecks(scope, id, version, plan, people, issues);
  const viaLms =
    !!plan.originalId &&
    !!(await db
      .prepare("SELECT 1 FROM lti_resource_links WHERE assignment_id=? LIMIT 1")
      .bind(plan.originalId)
      .first());
  for (const [index, window] of windows) {
    const room = plan.rooms[index]!;
    let proctor: StudentSitting["proctor"];
    if (room.proctored) {
      try {
        const c = connection(scope.env, tenantId);
        proctor = requirements(c);
        if (
          room.mode !== "remote" ||
          viaLms ||
          assignment.ltiLinkages.length ||
          base.secureBrowserRequired ||
          base.safeExamBrowser ||
          !base.iframeAllowed ||
          !base.allowedEmbedOrigins.includes(c.origin)
        )
          issues.push({
            room: index,
            message:
              "Constructor Proctor requires a remote, institutional sitting with the provider origin allowed for iframe delivery and no secure browser or LMS link.",
          });
      } catch {
        issues.push({
          room: index,
          message: "Configure Constructor Proctor for this institution before publication.",
        });
      }
    }
    const profiles = await profilesForSitting(
      db,
      tenantId,
      room.learners,
      new Date(
        Math.max(window.start, base.availableFrom ? Date.parse(base.availableFrom) : -Infinity),
      ).toISOString(),
    );
    for (const learner of room.learners) {
      const p = byId.get(learner);
      if (!p) continue;
      const override = overrides.get(learner) ?? null;
      const snapshot = profiles(learner, override);
      if (snapshot.profileIds.length) p.adjustments.push("Active profile at entry");
      if (override) {
        const settings = override.policyOverrides;
        if (settings.additionalTimeSeconds)
          p.adjustments.push("Extra time · " + settings.additionalTimeSeconds / 60 + " min");
        if (settings.timeLimitSeconds !== undefined)
          p.adjustments.push(
            settings.timeLimitSeconds === null
              ? "No time limit"
              : "Individual limit · " + settings.timeLimitSeconds / 60 + " min",
          );
        if (settings.maxAttempts !== undefined)
          p.adjustments.push("Attempt limit · " + settings.maxAttempts);
        if (
          settings.secureBrowserRequired !== undefined &&
          settings.secureBrowserRequired !== base.secureBrowserRequired
        )
          issues.push({
            room: index,
            learner,
            warning: true,
            message: settings.secureBrowserRequired
              ? "Individual policy requires secure browser."
              : "Individual policy removes the secure browser requirement.",
          });
      }
      try {
        const seat = personalWindow(room, plan.zone, window, base, override, snapshot);
        if (proctor) {
          seat.proctor = proctor;
          seat.software += " · Constructor Proctor";
          if (
            !seat.seconds ||
            (override?.policyOverrides.maxAttempts ?? base.maxAttempts) !== 1 ||
            override?.policyOverrides.secureBrowserRequired
          )
            issues.push({
              room: index,
              learner,
              message: "Proctored seats require a timed, single attempt without Safe Exam Browser.",
            });
        }
        if (viaLms) seat.viaLms = true;
        seats[learner] = seat;
        p.seat = seat;
        const allowance = snapshot.accommodations.additionalTestingTime;
        if (allowance?.mode === "time-multiplier")
          p.adjustments.push(allowance.multiplier + "× time");
        if (allowance?.mode === "fixed-minutes")
          p.adjustments.push("Profile adds " + allowance.fixedMinutes + " min");
        if (allowance?.mode === "unlimited") p.adjustments.push("Unlimited time");
        if (Date.parse(seat.lastStart) < window.end)
          issues.push({
            room: index,
            learner,
            message: "Earlier entry cutoff to preserve full time. Review the student preview.",
            warning: true,
          });
      } catch (e) {
        issues.push({ room: index, learner, message: e instanceof Error ? e.message : String(e) });
      }
    }
  }
  const other = await db
    .prepare(
      `SELECT a.title,s.assignment_id,seat.key AS learner,seat.value AS value FROM exam_schedules s JOIN assignments a ON s.assignment_id=a.id JOIN assessments t ON t.id=a.assessment_id,json_each(s.published,'$.seats') seat WHERE t.tenant_id=? AND a.status='active' AND a.id<>? AND seat.key IN (SELECT value FROM json_each(?))`,
    )
    .bind(tenantId, id, JSON.stringify(ids))
    .all<{ title: string; learner: string; value: string; assignment_id: string }>();
  for (const row of other.results) {
    const a = seats[row.learner],
      b = JSON.parse(row.value) as StudentSitting;
    // Definite overlaps block publication. A possible overlap for a late
    // arrival or an untimed exam needs staff review, not an indefinite block.
    const finish = (seat: StudentSitting, late = false) =>
      Date.parse(late || seat.seconds === null ? seat.lastStart : seat.opens) +
      (seat.seconds ?? 0) * 1000;
    if (
      a &&
      row.assignment_id !== plan.originalId &&
      Date.parse(a.opens) < finish(b, true) &&
      Date.parse(b.opens) < finish(a, true)
    )
      issues.push({
        learner: row.learner,
        ...(Date.parse(a.opens) < finish(b) && Date.parse(b.opens) < finish(a)
          ? { message: "Conflicts with " + row.title + ". Change the sitting." }
          : {
              warning: true,
              message: "Late entry may overlap " + row.title + ". Review both windows.",
            }),
      });
  }
  const makeups = await db
    .prepare(
      `SELECT s.assignment_id,seat.key AS learner FROM exam_schedules s,json_each(s.published,'$.seats') seat WHERE s.original_id=?`,
    )
    .bind(id)
    .all<{ assignment_id: string; learner: string }>();
  for (const row of makeups.results) {
    const p = byId.get(row.learner);
    if (p) p.makeup = row.assignment_id;
  }
  for (const p of people) {
    const entry = entries.get(p.id);
    const absent =
      previous[p.id] &&
      (assignment.status === "closed" || Date.parse(previous[p.id]!.lastStart) < Date.now());
    p.attendance =
      (p.makeup ? "Absent · Makeup " : "") +
      (entry
        ? [
            entry.submitted || entry.result ? "Submitted" : "Started",
            entry.result,
            entry.delivery && "LMS " + entry.delivery,
          ]
            .filter(Boolean)
            .join(" · ")
        : absent && !p.makeup
          ? "Absent"
          : "Not started");
  }
  const affected = [...new Set([...ids, ...Object.keys(previous)])].filter(
    (key) => JSON.stringify(previous[key]) !== JSON.stringify(seats[key]),
  );
  for (const learner of affected)
    if (entries.has(learner) || byId.get(learner)?.makeup)
      issues.push({
        learner,
        message: "Preserve the published placement for a started attempt or linked makeup.",
      });
  if (assignment.status === "closed")
    issues.push({ message: "Closed exams cannot be republished." });
  if (affected.some((key) => previous[key]?.proctor && !seats[key]?.proctor) && !plan.changeReason)
    issues.push({
      message: "Record the reason for approving an alternative to remote proctoring.",
    });
  const at = new Date().toISOString();
  if (action === "save") {
    await db
      .prepare(
        "INSERT INTO exam_schedules(assignment_id,draft) VALUES (?,?) ON CONFLICT(assignment_id) DO UPDATE SET draft=excluded.draft",
      )
      .bind(id, JSON.stringify(plan))
      .run();
  }
  const publish = action === "publish" && !issues.some((i) => !i.warning);
  if (publish) {
    const snapshot = JSON.stringify({
      plan,
      seats,
      version,
      defaults: proposed,
    } satisfies Publication);
    await db.batch([
      db
        .prepare(
          "UPDATE proctor_sessions SET active=0 WHERE assignment=? AND learner IN (SELECT value FROM json_each(?))",
        )
        .bind(id, JSON.stringify(affected)),
      db
        .prepare(
          "INSERT INTO exam_schedules(assignment_id,published,original_id) VALUES (?,?,?) ON CONFLICT(assignment_id) DO UPDATE SET draft=NULL,published=excluded.published,original_id=excluded.original_id",
        )
        .bind(id, snapshot, plan.originalId || null),
      db.prepare("UPDATE assignments SET status='active',updated_at=? WHERE id=?").bind(at, id),
      db
        .prepare(
          "INSERT INTO exam_schedule_history(assignment_id,actor,published_at,snapshot,affected) VALUES(?,?,?,?,?)",
        )
        .bind(id, actor, at, snapshot, JSON.stringify(affected)),
    ]);
  }
  const history = await db
    .prepare(
      "SELECT actor,published_at,affected,json_extract(snapshot,'$.plan.changeReason') AS reason FROM exam_schedule_history WHERE assignment_id=? ORDER BY id DESC",
    )
    .bind(id)
    .all<{ actor: string; published_at: string; reason?: string; affected: string }>();
  const standard = await readStandard(db, version, id);
  return {
    plan:
      (action === "publish" && publish) || (action === "read" && !draft)
        ? { ...plan, changeReason: undefined }
        : plan,
    version,
    standard: standard
      ? [
          standard.edition,
          ...standard.rules.map((r) => r.label + " " + r.value + " " + r.unit),
        ].join(" · ")
      : "No approved standard",
    duration: base.timeLimitSeconds,
    security: software(base),
    published: publish || !!live,
    sections: [...groups].map(([id, name]) => ({ id, name })),
    supervisors: staff.results,
    people,
    issues: action === "read" && !live && !draft ? [] : issues,
    changes: history.results.map((h) => ({
      reason: h.reason,
      at: h.published_at,
      actor: h.actor,
      affected: JSON.parse(h.affected),
    })),
  };
}
