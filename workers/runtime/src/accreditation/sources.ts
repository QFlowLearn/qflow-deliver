import JSZip from "jszip";
import type {
  AnnualPacket,
  EvidenceSnapshot,
  EvidenceFilter,
  PerformanceReport,
  ProgramSource,
} from "@harbor/attempt-protocol";
import type { StaffPrincipal } from "../staff/authorization";
import type { AccreditationWorkspace } from "@harbor/attempt-protocol";

export async function programs(db: D1Database, staff: StaffPrincipal) {
  const admin = staff.grants.some(
    (g) =>
      !g.assignmentId &&
      !g.delegation &&
      ["tenant-administrator", "assessment-manager"].includes(g.role),
  );
  const scoped = staff.grants.flatMap((g) =>
    g.delegation === "approver" && g.program ? [g.program] : [],
  );
  const records = await db
    .prepare(`SELECT DISTINCT s.id,s.title name,m.role FROM sections s
 LEFT JOIN accreditation_members m ON m.tenant=s.tenant_id AND m.program=s.id AND m.actor=? AND m.revoked IS NULL
 WHERE s.tenant_id=? AND (EXISTS(SELECT 1 FROM effective_advising_courses e WHERE e.program=s.id)
 OR EXISTS(SELECT 1 FROM institution_scope i WHERE i.cohort=s.id)
 OR EXISTS(SELECT 1 FROM accreditation_cycles c WHERE c.program=s.id AND c.tenant=s.tenant_id)) ORDER BY s.title,s.id`)
    .bind(staff.learnerId, staff.tenantId)
    .all<{ id: string; name: string; role: "Reader" | "Contributor" | null }>();
  const list: AccreditationWorkspace["programs"] = [];
  for (const r of records.results) {
    const role = admin || scoped.includes(r.id) ? "Chair" : r.role;
    if (role) list.push({ ...r, role });
  }
  return list;
}
export function annualSources(
  packet: AnnualPacket,
  minimum: number,
  replacement: string | null,
): ProgramSource[] {
  const f = packet.filter;
  return packet.years.map((year, i) => {
    const period = f.periods[i],
      counts = year.rows[0]?.counts;
    const suppressed =
      minimum > packet.minimum || year.rows.some((row) => row.status === "Suppressed");
    const definition = [
      period.standard + " at " + period.threshold + "%",
      f.minimum + " scored items",
      f.policy + " attempt",
      f.scores + " points",
      "Eligible students once",
    ].join(" · ");
    const method = JSON.stringify([
      period.skill,
      year.skill.version,
      period.standard,
      period.threshold,
      f.minimum,
      f.policy,
      f.scores,
      period.exclude,
    ]);
    const measure =
      !suppressed && counts?.sufficient && year.skill.version
        ? { met: counts.met, eligible: counts.sufficient, method, definition }
        : undefined;
    return {
      id: packet.id + "#" + i,
      label: year.period + " · " + (year.skill.label ?? year.skill.id) + " · " + packet.id,
      kind: "Attainment",
      date: period.to,
      edition: year.skill.version ?? "Unknown",
      mapping: period.skill,
      courses: period.assignments,
      issue: suppressed
        ? "Suppressed"
        : !year.skill.version
          ? "Incompatible"
          : !measure
            ? "Missing"
            : undefined,
      measure,
      summary: measure
        ? measure.met + " of " + measure.eligible + " · " + definition
        : suppressed
          ? "Withheld by reporting policy"
          : !year.skill.version
            ? "Unknown competency edition"
            : "No eligible denominator",
      replacement: replacement ?? undefined,
      replaces: packet.finding.supersedes || undefined,
    };
  });
}
export async function sources(db: D1Database, tenant: string, program: string) {
  const minimum =
    (await db
      .prepare("SELECT minimum_learners FROM competency_reporting_policy WHERE tenant_id=?")
      .bind(tenant)
      .first<number>("minimum_learners")) ?? 5;
  const courses = (
    await db
      .prepare(
        `SELECT DISTINCT c.assignment FROM effective_advising_courses c JOIN assignments x ON x.id=c.assignment JOIN assessments t ON t.id=x.assessment_id WHERE c.program=? AND t.tenant_id=?`,
      )
      .bind(program, tenant)
      .all<{ assignment: string }>()
  ).results.map((c) => c.assignment);
  const catalog: ProgramSource[] = [];
  const annual = await db
    .prepare(
      `SELECT r.snapshot,n.packet_id replacement,p.minimum_learners minimum FROM annual_reviews r JOIN competency_packets p ON r.packet_id=p.id LEFT JOIN annual_reviews n ON n.supersedes=r.packet_id WHERE r.program=? AND p.tenant_id=? ORDER BY p.created_at DESC`,
    )
    .bind(program, tenant)
    .all<{ snapshot: string; replacement: string | null; minimum: number }>();
  for (const record of annual.results) {
    const packet = JSON.parse(record.snapshot) as AnnualPacket;
    if (packet.filter.program !== program) continue;
    for (const source of annualSources(packet, minimum, record.replacement)) {
      if (!source.courses.every((id) => courses.includes(id)) || record.minimum < minimum) {
        source.issue = "Suppressed";
        delete source.measure;
        source.summary = "Access or reporting policy changed";
      }
      catalog.push(source);
    }
  }
  const reports = await db
    .prepare(
      `SELECT r.id,r.snapshot,r.assignment_id course,a.title,(SELECT max(edition) FROM performance_reports WHERE assignment_id=r.assignment_id) latest FROM performance_reports r JOIN assignments a ON a.id=r.assignment_id WHERE r.assignment_id IN (SELECT value FROM json_each(?)) ORDER BY r.edition DESC`,
    )
    .bind(JSON.stringify(courses))
    .all<{ id: string; snapshot: string; course: string; title: string; latest: number }>();
  for (const r of reports.results) {
    const report = JSON.parse(r.snapshot) as PerformanceReport;
    if (!report.approvedAt) continue;
    const suppressed = report.submissions - report.missing < minimum;
    catalog.push({
      id: r.id,
      kind: "Report",
      label: r.title + " · Report " + report.edition,
      date: report.approvedAt.slice(0, 10),
      edition: String(report.edition),
      mapping: r.course,
      courses: [r.course],
      replacement: r.latest > report.edition ? "Edition " + r.latest : undefined,
      issue: suppressed ? "Suppressed" : undefined,
      summary: suppressed
        ? "Withheld by reporting policy"
        : "Approved performance report · " +
          report.submissions +
          " submissions" +
          (report.final.mean == null ? "" : " · Mean " + report.final.mean.toFixed(2) + "%"),
    });
  }
  const packets = await db
    .prepare(
      "SELECT id,scope,minimum_learners minimum,created_at FROM competency_packets WHERE tenant_id=? AND scope NOT LIKE 'annual:%' ORDER BY created_at DESC",
    )
    .bind(tenant)
    .all<{ id: string; scope: string; minimum: number; created_at: string }>();
  for (const p of packets.results) {
    const f = JSON.parse(p.scope) as EvidenceFilter;
    if (
      !f.assignmentIds?.length ||
      !f.assignmentIds.every((id) => courses.includes(id)) ||
      (f.section && f.section !== program)
    )
      continue;
    const base = {
      date: p.created_at.slice(0, 10),
      edition: p.id,
      mapping: f.competency,
      courses: f.assignmentIds,
    };
    if (p.minimum < minimum) {
      for (const course of f.assignmentIds)
        for (const kind of ["Competency", "Follow-up"] as const)
          catalog.push({
            ...base,
            id: p.id + "#" + course + (kind === "Follow-up" ? "#follow" : ""),
            label: p.id,
            kind,
            issue: "Suppressed",
            summary: "Withheld by reporting policy",
          });
      continue;
    }
    const data = await db
      .prepare("SELECT packet FROM competency_packets WHERE id=? AND tenant_id=?")
      .bind(p.id, tenant)
      .first<number[]>("packet");
    if (!data) continue;
    const zip = await JSZip.loadAsync(new Uint8Array(data));
    const raw = await zip.file("evidence.json")?.async("string");
    if (!raw) continue;
    const snapshot = JSON.parse(raw) as EvidenceSnapshot;
    for (const row of snapshot.rows) {
      if (!courses.includes(row.assignmentId)) continue;
      const id = p.id + "#" + row.assignmentId,
        label = row.title + " · " + p.id;
      const issue =
        row.status === "Suppressed"
          ? "Suppressed"
          : row.status === "Incompatible version"
            ? "Incompatible"
            : row.status !== "Scored"
              ? "Missing"
              : undefined;
      catalog.push({
        ...base,
        id,
        label,
        kind: "Competency",
        courses: [row.assignmentId],
        issue,
        summary: issue
          ? row.status
          : "Scored · " +
            row.aligned +
            " mapped items" +
            (row.counts
              ? " · " +
                row.counts.learners +
                " learners · " +
                row.counts.earned +
                " of " +
                row.counts.possible +
                " points"
              : ""),
      });
      if (row.followUp)
        catalog.push({
          ...base,
          id: id + "#follow",
          kind: "Follow-up",
          label,
          courses: [row.assignmentId],
          issue:
            issue ?? (row.followUp.startsWith("Follow-up suppressed") ? "Suppressed" : undefined),
          summary: issue ? "Withheld" : row.followUp,
        });
    }
  }
  return catalog;
}
