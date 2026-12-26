import { performanceHtml } from "../../../reports/performance-html";
import { amendmentPlan, approveAmendment } from "../../../results/standard-amendments";
import { withAssignment, type InstructorContext } from "../context";
import { readJsonObject } from "../../route-request-utils";
import { committeeMinimum, performanceWorkspace } from "../services/performance-report";
import { LaunchRequestError } from "../../../launch/create-preview-attempt";
export function handlePerformanceReport(c: InstructorContext) {
  c.header("Cache-Control", "private, no-store");
  return withAssignment(c, async (scope, id) => {
    const html = c.req.query("html");
    const edition = html ?? c.req.query("pdf");
    if (edition !== undefined && c.req.method === "GET") {
      const report = await scope.db
        .prepare("SELECT pdf,snapshot FROM performance_reports WHERE assignment_id=? AND id=?")
        .bind(id, edition)
        .first<{ snapshot: string; pdf: number[] }>();
      if (!report) throw new LaunchRequestError(404, "Report not found.");
      const snapshot = JSON.parse(report.snapshot);
      if (
        snapshot.passing &&
        Math.min(snapshot.submissions, snapshot.followUpMinimum ?? Infinity) <
          (await committeeMinimum(scope.db, id)) &&
        !snapshot.passing.startsWith("Passing outcomes suppressed")
      )
        throw new LaunchRequestError(403, "Cohort too small for this edition.");
      if (html !== undefined)
        return c.body(performanceHtml(snapshot), 200, {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Disposition": 'attachment; filename="' + snapshot.id + '.html"',
        });
      if (snapshot.pdfLimitation) throw new LaunchRequestError(409, snapshot.pdfLimitation);
      return c.body(new Uint8Array(report.pdf), 200, {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'attachment; filename="' + edition + '.pdf"',
      });
    }
    const body = c.req.method === "POST" ? await readJsonObject(c.req.raw) : undefined;
    const actor = c.get("staffActor");
    if (body?.action === "amend") await approveAmendment(scope.db, id, actor.actorId, body);
    const workspace = await performanceWorkspace(
      scope.db,
      id,
      actor,
      body?.action === "amend" ? undefined : body,
    );
    if (workspace.draft.standardEdition) {
      workspace.amendment = (await amendmentPlan(scope.db, id))?.preview;
      workspace.policyHistory = (
        await scope.db
          .prepare(
            "SELECT actor,approved_at,reason,json_extract(policy,'$.edition') edition FROM standard_amendments WHERE assignment_id=? ORDER BY id DESC",
          )
          .bind(id)
          .all<{ actor: string; approved_at: string; reason: string; edition: string }>()
      ).results;
    }
    return c.json(workspace);
  });
}
