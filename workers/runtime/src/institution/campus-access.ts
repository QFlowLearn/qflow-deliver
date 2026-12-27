import type { StaffGrant } from "../staff/permissions";
import { signQflowValue } from "../routes/qflow/signature";
import { reject } from "./catalog";

export interface CampusEnv {
  HARBOR_DB: D1Database;
  QFLOW_HANDOFF_SECRET?: string;
  QFLOW_AUTHOR_ORIGIN?: string;
}
export type Teaching = {
  exam: string;
  version: string;
  registration: string;
  context: string;
  subject: string;
  section: string;
  maximum: number;
  expires: string;
  revoked: string | null;
  workspace: string | null;
  publication: string | null;
  member: string | null;
  receipt: string | null;
};

export async function authorProof(
  env: CampusEnv,
  course: Pick<Teaching, "workspace" | "publication" | "member" | "version">,
) {
  const { workspace, publication, member, version } = course;
  if (!workspace && !publication && !member) return null;
  const origin = env.QFLOW_AUTHOR_ORIGIN;
  const secret = env.QFLOW_HANDOFF_SECRET?.trim();
  if (!workspace || !publication || !member || !origin || !secret)
    reject("Configure Author and select the workspace member.", 503);
  if (
    !(await env.HARBOR_DB.prepare(
      "SELECT 1 FROM qflow_tenant_links l JOIN qflow_publish_requests p ON p.qflow_tenant_id=l.qflow_tenant_id AND p.tenant_id=l.tenant_id WHERE p.id=? AND p.qflow_tenant_id=? AND p.assessment_version_id=? AND l.status='active' AND l.effective_at<=?4 AND (l.expires_at IS NULL OR l.expires_at>?4)",
    )
      .bind(publication, workspace, version, new Date().toISOString())
      .first())
  )
    reject("Check the active Author workspace link.", 403);
  const url = new URL(origin);
  if (url.protocol !== "https:" || url.origin !== origin)
    reject("Configure a secure Author origin.", 503);
  const query = [Date.now(), workspace, publication, member].join("/");
  const signature = await signQflowValue("campus-v1:" + query, secret);
  const response = await fetch(new URL("/api/campus/verification", url), {
    redirect: "manual",
    headers: { "x-qflow-campus": query, "x-qflow-campus-signature": signature },
  }).catch(() => null);
  if (!response?.ok)
    reject("Author could not verify the published edition. Check the connection and receipt.", 503);
  const proof = await response.json<Record<string, unknown>>();
  if (
    proof.workspace !== workspace ||
    proof.publication !== publication ||
    proof.user !== member ||
    proof.version !== version ||
    proof.canTeach !== true ||
    typeof proof.receipt !== "string" ||
    !proof.receipt
  )
    reject("Check the Author edition and current workspace teaching permission.", 403);
  return proof.receipt;
}

export async function teaching(
  env: CampusEnv,
  registration: string,
  context: string,
  subject: string,
) {
  const rows =
    await env.HARBOR_DB.prepare(`SELECT c.*,a.title FROM campus_courses c JOIN assignments a ON a.id=c.exam AND a.assessment_version_id=c.version JOIN assessments t ON t.id=a.assessment_id JOIN lti_registrations r ON r.id=c.registration AND r.tenant_id=t.tenant_id
 WHERE c.registration=? AND c.context=? AND c.subject=? AND c.revoked IS NULL AND c.expires>? AND a.status='active' ORDER BY a.title`)
      .bind(registration, context, subject, new Date().toISOString())
      .all<Teaching & { title: string }>();
  const permitted = [];
  for (const row of rows.results) {
    if ((await authorProof(env, row)) !== row.receipt)
      reject("Review the publication reference.", 403);
    permitted.push(row);
  }
  return permitted;
}

// Bind staff authority to this particular verified course launch. A learner launch by the
// same person in another course must never inherit an instructor session.
export async function campusGrants(env: CampusEnv, session: string): Promise<StaffGrant[]> {
  const launch = await env.HARBOR_DB.prepare(
    "SELECT registration,context,subject FROM campus_staff_sessions WHERE session=?",
  )
    .bind(session)
    .first<{ registration: string; context: string; subject: string }>();
  if (!launch) return [];
  const courses = await teaching(env, launch.registration, launch.context, launch.subject);
  return courses.map((c) => ({
    role: "assessment-manager",
    assignmentId: c.exam,
    id: "campus:" + c.exam,
    delegation: "coordinator",
  }));
}
