import type {
  LegacyMatch,
  Plan,
  ReleasedTask,
  StudentCase,
  TaskDetail,
  Work,
} from "@harbor/attempt-protocol";
import { checklist, worklist, disputed, disposition } from "../results/follow-up";

export function campusDay(zone: string, instant: string) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(new Date(instant));
}

type Release = {
  id: number;
  message: number;
  acknowledged: string | null;
  learner: string;
  assignment: string;
  course: string;
  activity: string;
};
type Task = Release & { row: Work; summary: ReleasedTask };

// Match actual event identity. Program joins must never multiply a student's inbox.
// Makeup seats also require the original course target.
const target = (assignment: string) => `(
 EXISTS(SELECT 1 FROM assignment_learner_targets x WHERE x.assignment_id=${assignment} AND x.learner_id=e.learner_id)
 OR EXISTS(SELECT 1 FROM assignment_section_targets x JOIN sections s ON s.id=x.section_id
 JOIN section_memberships m ON m.section_id=s.id WHERE x.assignment_id=${assignment}
 AND s.tenant_id=?1 AND m.learner_id=e.learner_id AND m.status='active' AND m.role IN ('learner','student')))`;
export async function released(
  db: D1Database,
  tenant: string,
  scope: { learner: string } | { program: string },
  now: string,
  onlyAssignment?: string,
) {
  const byStudent = "learner" in scope;
  const query = `WITH grouped AS (
 SELECT min(e.id) id,max(e.id) message,e.learner_id learner,e.assignment_id assignment,
 coalesce(unit.name || ' · ','') || a.title course,e.activity
 FROM follow_up_events e JOIN assignments a ON a.id=e.assignment_id
 JOIN assessments t ON t.id=a.assessment_id AND t.tenant_id=?1
 JOIN harbor_learners l ON l.id=e.learner_id AND l.tenant_id=?1
 LEFT JOIN exam_schedules makeup ON makeup.assignment_id=a.id
 LEFT JOIN institution_exams exam ON exam.assignment=coalesce(makeup.original_id,a.id)
 LEFT JOIN institution_units unit ON unit.id=exam.course AND unit.tenant=?1
 WHERE ${
   byStudent
     ? "e.learner_id=?2"
     : `EXISTS(SELECT 1 FROM effective_advising_courses ac
 JOIN section_memberships m ON m.section_id=ac.program AND m.learner_id=e.learner_id
 WHERE ac.program=?2 AND ac.assignment=coalesce(makeup.original_id,a.id)
 AND m.status='active' AND m.role IN ('learner','student'))`
 }
 AND (?3 IS NULL OR a.id=?3) AND ${target("a.id")}
 AND (makeup.original_id IS NULL OR (
 EXISTS(SELECT 1 FROM json_each(makeup.published,'$.seats') WHERE key=e.learner_id)
 AND ${target("makeup.original_id")}))
 GROUP BY e.learner_id,e.assignment_id,e.activity)
 SELECT g.*,ack.acknowledged FROM grouped g LEFT JOIN follow_up_acknowledgements ack ON ack.event=g.message ORDER BY assignment,id`;
  const { results } = await db
    .prepare(query)
    .bind(tenant, byStudent ? scope.learner : scope.program, onlyAssignment ?? null)
    .all<Release>();
  const tasks: Task[] = [];
  for (const assignment of new Set(results.map((r) => r.assignment))) {
    // One faculty calculation per exam, shared by all eligible advisees.
    const list = await worklist(
      db,
      assignment,
      tenant,
      null,
      byStudent ? scope.learner : undefined,
    );
    const rows = new Map(list.rows.map((row) => [JSON.stringify([row.learner, row.key]), row]));
    for (const r of results) {
      if (r.assignment !== assignment) continue;
      const row = rows.get(JSON.stringify([r.learner, r.activity]));
      const last = row?.history.at(-1);
      if (!row || !last) continue;
      const { group, status, due } = disposition(row);
      tasks.push({
        ...r,
        row,
        summary: {
          id: r.id,
          course: r.course,
          title: last.task.title,
          group,
          status,
          zone: list.zone,
          due,
          overdue: group === "Open" && !!due && campusDay(list.zone, now) > due,
        },
      });
    }
  }
  return tasks.sort((a, b) => a.summary.due.localeCompare(b.summary.due) || a.id - b.id);
}

export async function learnerChecklist(db: D1Database, id: string, learner: string) {
  const tenant = await db
    .prepare("SELECT tenant_id FROM harbor_learners WHERE id=?")
    .bind(learner)
    .first<string>("tenant_id");
  if (!tenant) return [];
  return (await released(db, tenant, { learner }, new Date().toISOString(), id)).map(
    (t) => studentDetail(t).instructions,
  );
}

export function studentDetail(task: Task): TaskDetail {
  const { row, summary, message, acknowledged } = task;
  const last = row.history.at(-1)!;
  const [instructions] = checklist([row], summary.zone);
  return {
    ...summary,
    message,
    acknowledged,
    instructions: { ...instructions, release: task.id },
    checkAssignment:
      summary.group === "Open" && row.checks.some((c) => c.id === last.assignment)
        ? last.assignment
        : undefined,
  };
}

export function advisorPlan(task: Task): Plan {
  const { row, assignment, summary, activity } = task;
  const last = row.history.at(-1)!;
  const reviewingCheck = ["Review check", "Confirm pass", "Review attempt"].includes(row.status);
  const evidence = reviewingCheck
    ? row.checks.find((c) => c.id === last.assignment)?.attempts[0]
    : row.source;
  return {
    id: "exam:" + summary.id,
    title: summary.title,
    url: "",
    due: summary.due,
    verified: summary.status === "Verified" ? last.at : null,
    exam: {
      assignment,
      review: disputed(row.status)
        ? { reason: row.status, at: evidence?.decidedAt ?? evidence?.at }
        : undefined,
      acknowledged: task.acknowledged ?? undefined,
      activity,
      course: summary.course,
      edition: last.source.decision!.edition,
      zone: summary.zone,
      status: summary.status,
      group: summary.group,
      requirements: last.indices.map((i) => last.source.decision!.requirements[i].label),
      changes: row.history.map((e) => ({
        at: e.at,
        status: e.status,
        due: e.due,
        action: e.action,
        check: e.check?.decision?.state,
      })),
    },
  };
}

export function legacyMatches(students: Map<string, StudentCase>, tasks: Task[]): LegacyMatch[] {
  const preview: LegacyMatch[] = [];
  for (const student of students.values()) {
    for (const plan of student.plans) {
      if (plan.exam) continue;
      const candidates = tasks
        .filter((t) => t.learner === student.id)
        .map((t) => ({
          id: "exam:" + t.id,
          course: t.course,
          title: t.summary.title,
          due: t.row.history.at(-1)!.due,
          match: plan.id === "exam:" + t.id || plan.url === t.row.task.resource,
        }));
      const count = candidates.filter((c) => c.match).length;
      preview.push({
        learner: student.id,
        name: student.name,
        plan,
        candidates,
        status: count === 0 ? "Unmatched" : count === 1 ? "Matched" : "Ambiguous",
      });
    }
  }
  return preview;
}
