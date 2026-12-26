import type { ExamSchedule, StudentSitting } from "@harbor/attempt-protocol";
import { LaunchRequestError } from "../launch/create-preview-attempt";

export interface Publication {
  defaults?: import("../institution/policy").AppliedDefaults;
  plan: ExamSchedule;
  version: string;
  seats: Record<string, StudentSitting>;
}
export async function schedule(db: D1Database, id: string) {
  const row = await db
    .prepare("SELECT draft,published FROM exam_schedules WHERE assignment_id=?")
    .bind(id)
    .first<{ draft: string | null; published: string | null }>();
  return {
    draft: row?.draft ? (JSON.parse(row.draft) as ExamSchedule) : null,
    live: row?.published ? (JSON.parse(row.published) as Publication) : null,
  };
}
export async function makeupFor(db: D1Database, id: string, learner: string) {
  return db
    .prepare(
      `SELECT s.assignment_id FROM exam_schedules s, json_each(s.published,'$.seats') seat WHERE original_id=? AND seat.key=?`,
    )
    .bind(id, learner)
    .first<string>("assignment_id");
}
export function seatFor(live: Publication, id: string) {
  if (!Object.hasOwn(live.seats, id))
    throw new LaunchRequestError(403, "No published sitting for this learner");
  return live.seats[id]!;
}
export function allowedAt(seat: StudentSitting, now: number) {
  return now >= Date.parse(seat.opens) && now <= Date.parse(seat.lastStart);
}
export function supervisorRooms(live: Publication, actor: string) {
  const rooms = live.plan.rooms.filter((room) => room.supervisors.includes(actor));
  return new Map(rooms.flatMap((room) => room.learners.map((id) => [id, room.name] as const)));
}
