export interface Sitting {
  proctored?: boolean;
  name: string;
  mode: "on-site" | "remote";
  instructions: string;
  capacity: number;
  opens: string;
  lastStart: string;
  close: string;
  supervisors: string[];
  learners: string[];
}
export interface ExamSchedule {
  changeReason?: string;
  zone: string;
  rooms: Sitting[];
  originalId: string;
  gradePolicy: "" | "absence-only";
}
export interface StudentSitting {
  proctor?: {
    binding: string;
    support: string;
    notice: string;
    alternative: string;
    retention: string;
    continuity: string;
  };
  name: string;
  mode: Sitting["mode"];
  instructions: string;
  zone: string;
  opens: string;
  lastStart: string;
  close: string | null;
  seconds: number | null;
  software: string;
  viaLms?: boolean;
}
export interface SchedulePerson {
  id: string;
  name: string;
  sections: string[];
  seat?: StudentSitting;
  adjustments: string[];
  attendance: string;
  makeup?: string;
}
export interface ScheduleWorkspace {
  plan: ExamSchedule;
  published: boolean;
  version: string;
  standard: string;
  security: string;
  duration: number | null;
  people: SchedulePerson[];
  supervisors: { id: string; name: string }[];
  sections: { id: string; name: string }[];
  issues: { message: string; room?: number; learner?: string; warning?: boolean }[];
  changes: { reason?: string; at: string; actor: string; affected: string[] }[];
}
