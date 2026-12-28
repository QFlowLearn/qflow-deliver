import { staffTeams } from "../team-readiness";
import { handleFollowUp } from "./handlers/follow-up";
import { handleCompetencyEvidence } from "./handlers/competency-evidence";
import { handlePerformanceReport } from "./handlers/performance-report";
import { handleExamReview } from "./handlers/exam-review";
import type { Hono } from "hono";
import type { InstructorRouteEnv } from "./middleware";
import {
  handleInstructorAssignmentReportBundle,
  handleInstructorAssignmentReportDataDictionary,
  handleInstructorAssignmentReporting,
  handleInstructorLearnerReport,
  handleInstructorLearnerReportBundle,
  handleInstructorReportDataDictionary,
  handleInstructorReportExportCatalog,
  handleInstructorScoreAmendmentOptions,
  handleInstructorScoreAmendmentCreate,
  handleInstructorScoreAmendmentDeactivate,
  handleInstructorScoreAmendmentExport,
  handleInstructorScoreAmendmentList,
  handleInstructorScoreAmendmentPreview,
} from "./handlers/reporting";

export function registerReportingRoutes(instructor: Hono<InstructorRouteEnv>): void {
  instructor.get("/competency-evidence", handleCompetencyEvidence);
  instructor.post("/competency-evidence", handleCompetencyEvidence);
  instructor.get("/report-exports/catalog", handleInstructorReportExportCatalog);
  instructor.get("/report-exports/data-dictionary", handleInstructorReportDataDictionary);
  instructor.get(
    "/assignments/:assignmentId/report-exports/data-dictionary",
    handleInstructorAssignmentReportDataDictionary,
  );
  instructor.get(
    "/assignments/:assignmentId/report-exports/bundle",
    handleInstructorAssignmentReportBundle,
  );
  instructor.get(
    "/assignments/:assignmentId/learners/:learnerId/report-exports/bundle",
    handleInstructorLearnerReportBundle,
  );
  instructor.get("/assignments/:assignmentId/teams", staffTeams);
  instructor.post("/assignments/:assignmentId/teams", staffTeams);
  instructor.get("/assignments/:assignmentId/follow-up", handleFollowUp);
  instructor.post("/assignments/:assignmentId/follow-up", handleFollowUp);
  instructor.get("/assignments/:assignmentId/performance-report", handlePerformanceReport);
  instructor.post("/assignments/:assignmentId/performance-report", handlePerformanceReport);
  instructor.get("/assignments/:assignmentId/exam-review", handleExamReview);
  instructor.post("/assignments/:assignmentId/exam-review", handleExamReview);
  instructor.get("/assignments/:assignmentId/reporting", handleInstructorAssignmentReporting);
  instructor.get(
    "/assignments/:assignmentId/learners/:learnerId/report",
    handleInstructorLearnerReport,
  );
  instructor.get(
    "/assignments/:assignmentId/score-amendments/export",
    handleInstructorScoreAmendmentExport,
  );
  instructor.post(
    "/assignments/:assignmentId/score-amendments/preview",
    handleInstructorScoreAmendmentPreview,
  );
  instructor.post(
    "/assignments/:assignmentId/score-amendments/:amendmentId/deactivate",
    handleInstructorScoreAmendmentDeactivate,
  );
  instructor.get(
    "/assignments/:assignmentId/score-amendments/options",
    handleInstructorScoreAmendmentOptions,
  );
  instructor.get("/assignments/:assignmentId/score-amendments", handleInstructorScoreAmendmentList);
  instructor.post(
    "/assignments/:assignmentId/score-amendments",
    handleInstructorScoreAmendmentCreate,
  );
}
