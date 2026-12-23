import { withAssignment, type InstructorContext } from "../context";
import { readJsonObject } from "../../route-request-utils";
import { performanceWorkspace } from "../services/performance-report";
import { LaunchRequestError } from "../../../launch/create-preview-attempt";
export function handlePerformanceReport(c: InstructorContext) {
  c.header("Cache-Control", "private, no-store");
  return withAssignment(c, async (scope, id) => {
    const edition = c.req.query("pdf");
    if (edition !== undefined && c.req.method === "GET") {
      const report = await scope.db
        .prepare("SELECT pdf FROM performance_reports WHERE assignment_id=? AND id=?")
        .bind(id, edition)
        .first<{ pdf: number[] }>();
      if (!report) throw new LaunchRequestError(404, "Report not found.");
      return c.body(new Uint8Array(report.pdf), 200, {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'attachment; filename="' + edition + '.pdf"',
      });
    }
    const body = c.req.method === "POST" ? await readJsonObject(c.req.raw) : undefined;
    return c.json(await performanceWorkspace(scope.db, id, c.get("staffActor"), body));
  });
}
