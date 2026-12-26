import { integrity } from "../../integrity/cases";
import { supervise } from "../../supervision/staff";
import { staffReadiness } from "../../readiness/staff";
import { continuation } from "../../continuation/routes";
import { handleSchedule } from "./handlers/schedule";
import type { Hono } from "hono";
import type { InstructorRouteEnv } from "./middleware";
import {
  handleInstructorAssignmentActivate,
  handleInstructorAssignmentCapabilities,
  handleInstructorAssignmentClose,
  handleInstructorAssignmentCreate,
  handleInstructorAssignmentLearnerOverrideRead,
  handleInstructorAssignmentLearnerOverrideUpsert,
  handleInstructorAssignmentList,
  handleInstructorAssignmentRead,
  handleInstructorAssignmentResults,
  handleInstructorAssignmentRoster,
  handleInstructorAssignmentUpdate,
  handleInstructorAssessmentVersionList,
  handleInstructorLearnerList,
  handleInstructorSectionList,
} from "./handlers/core";

export function registerCoreRoutes(instructor: Hono<InstructorRouteEnv>): void {
  instructor.get("/assignments/:assignmentId/integrity", integrity);
  instructor.post("/assignments/:assignmentId/integrity", integrity);
  instructor.get("/assignments/:assignmentId/supervision", supervise);
  instructor.post("/assignments/:assignmentId/supervision", supervise);
  instructor.get("/assignments/:assignmentId/readiness", staffReadiness);
  instructor.post("/assignments/:assignmentId/readiness", staffReadiness);
  instructor.get("/assignments/:assignmentId/continuation", continuation);
  instructor.post("/assignments/:assignmentId/continuation", continuation);
  instructor.get("/assignments/:assignmentId/schedule", handleSchedule);
  instructor.post("/assignments/:assignmentId/schedule", handleSchedule);
  instructor.get("/assignments", handleInstructorAssignmentList);
  instructor.post("/assignments", handleInstructorAssignmentCreate);
  instructor.get("/assessment-versions", handleInstructorAssessmentVersionList);
  instructor.get("/sections", handleInstructorSectionList);
  instructor.get("/learners", handleInstructorLearnerList);
  instructor.post("/assignments/:assignmentId/activate", handleInstructorAssignmentActivate);
  instructor.post("/assignments/:assignmentId/close", handleInstructorAssignmentClose);
  instructor.get("/assignments/:assignmentId/roster", handleInstructorAssignmentRoster);
  instructor.get("/assignments/:assignmentId/capabilities", handleInstructorAssignmentCapabilities);
  instructor.get("/assignments/:assignmentId/results", handleInstructorAssignmentResults);
  instructor.get(
    "/assignments/:assignmentId/learners/:learnerId/override",
    handleInstructorAssignmentLearnerOverrideRead,
  );
  instructor.put(
    "/assignments/:assignmentId/learners/:learnerId/override",
    handleInstructorAssignmentLearnerOverrideUpsert,
  );
  instructor.get("/assignments/:assignmentId", handleInstructorAssignmentRead);
  instructor.put("/assignments/:assignmentId", handleInstructorAssignmentUpdate);
}
