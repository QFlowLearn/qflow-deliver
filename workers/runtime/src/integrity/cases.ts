import {
  dispositions,
  disclosureText,
  type Stage,
  type IntegrityEvidence,
  type IntegrityCaseEvent,
  type CaseHeader,
  type IntegrityDesk,
  type CaseDetail,
} from "@harbor/attempt-protocol";
import { withAssignment, type InstructorContext } from "../routes/instructor/context";
import { readJsonObject } from "../routes/route-request-utils";
import { reject } from "../institution/catalog";
import { evidence, submissions } from "./evidence";
import { receiptBursts } from "./compare";

function note(value: unknown) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 1000 ||
    /https?:|www\.|data:|bearer\s|(?:password|secret|token|credential|api.?key)\s*[:=]|eyJ[\w-]+\.[\w-]+\./i.test(
      value,
    )
  )
    reject("Enter a reason up to 1,000 characters without links or credentials.");
  return value.trim();
}
async function reviewers(db: D1Database, tenant: string, actor: string) {
  const people = (
    await db
      .prepare(`SELECT DISTINCT l.id,l.display_name name FROM staff_grants g JOIN harbor_learners l ON l.id=g.learner_id AND l.tenant_id=g.tenant_id
 WHERE g.tenant_id=? AND g.role IN ('tenant-administrator','assessment-manager') AND g.assignment_id IS NULL AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR julianday(g.expires_at)>julianday('now')) ORDER BY name,l.id`)
      .bind(tenant)
      .all<{ id: string; name: string }>()
  ).results;
  if (actor === "local-demo-staff") people.push({ id: actor, name: "Local demo staff" });
  return people;
}
async function retention(db: D1Database, tenant: string) {
  return db
    .prepare("SELECT days FROM integrity_retention WHERE tenant=?")
    .bind(tenant)
    .first<number>("days");
}
export async function intake(
  db: D1Database,
  tenant: string,
  assignment: string,
  actor: string,
  source: string,
  reference: string,
  reason: unknown,
  first: string | null,
  second: string | null,
  referral = false,
) {
  const days = await retention(db, tenant);
  if (!days) reject("Ask an administrator to set integrity case retention first.", 409);
  const owner = referral
    ? (await reviewers(db, tenant, actor)).find((p) => p.id !== actor)?.id
    : actor;
  if (!owner) reject("Assign an independent assessment manager first.", 409);
  const now = new Date(),
    id = crypto.randomUUID();
  await db.batch([
    db
      .prepare("INSERT INTO integrity_cases VALUES(?,?,?,?,?,?)")
      .bind(
        id,
        assignment,
        source,
        reference,
        now.toISOString(),
        new Date(now.getTime() + days * 86400000).toISOString(),
      ),
    db
      .prepare(
        "INSERT INTO integrity_history(case_id,actor,at,action,stage,owner,rationale,first_attempt,second_attempt) VALUES(?,?,?,?,?,?,?,?,?)",
      )
      .bind(
        id,
        actor,
        now.toISOString(),
        referral ? "Supervisor referral" : "Opened",
        "Intake",
        owner,
        note(reason),
        first,
        second,
      ),
  ]);
  return id;
}
function changes(old: IntegrityEvidence | undefined, now: IntegrityEvidence) {
  if (!old) return [];
  const keys: (keyof IntegrityEvidence)[] = [
    "attempts",
    "corrections",
    "provider",
    "forms",
    "comparison",
    "population",
    "timeline",
    "bursts",
    "exposure",
    "method",
  ];
  return keys.filter((k) => JSON.stringify(old[k]) !== JSON.stringify(now[k]));
}
export function integrity(c: InstructorContext) {
  c.header("Cache-Control", "private, no-store");
  return withAssignment(c, async ({ db, tenantId: tenant, env }, id) => {
    const staff = c.get("staffActor"),
      actor = staff.actorId,
      admin = c
        .get("staffGrants")
        .some((g) => g.role === "tenant-administrator" && !g.assignmentId);
    const body: Record<string, unknown> =
      c.req.method === "POST" ? await readJsonObject(c.req.raw) : {};
    const now = new Date().toISOString();
    await db
      .prepare(
        "DELETE FROM integrity_cases WHERE expires<=? AND assignment IN (SELECT x.id FROM assignments x JOIN assessments t ON t.id=x.assessment_id WHERE t.tenant_id=?)",
      )
      .bind(now, tenant)
      .run();
    const people = await reviewers(db, tenant, actor);
    const attempts = await submissions(db, tenant, id);
    const local = attempts.filter((a) => a.assignment === id);
    const sources = (
      await db
        .prepare(`SELECT id,'Incident' source,category||' · '||room||' · '||opened label FROM exam_incidents WHERE assignment_id=?1
 UNION ALL SELECT CAST(id AS TEXT),'Exam review','Review #'||id||' · '||coalesce(json_extract(action_json,'$.type'),'Review')||' · '||created_at FROM exam_review_events WHERE assignment_id=?1`)
        .bind(id)
        .all<IntegrityDesk["sources"][number]>()
    ).results;
    const action = body.action;
    let key = typeof body.caseId === "string" ? body.caseId : c.req.query("case");
    const pair = () => {
      const first = typeof body.first === "string" && body.first ? body.first : null;
      const second = typeof body.second === "string" && body.second ? body.second : null;
      if (
        (first && !local.some((a) => a.id === first)) ||
        (second && (!first || first === second || !attempts.some((a) => a.id === second)))
      )
        reject("Select submissions in scope.");
      return { first, second };
    };
    let preview: IntegrityEvidence | undefined;
    if (action === "preview") {
      const { first, second } = pair();
      if (!first || key) reject("Select a submission from this exam.");
      preview = await evidence(env, tenant, id, attempts, first, second, "Submission", first, now);
    }
    if (action === "retention") {
      const days = Number(body.days);
      if (!admin) reject("Administrator required.", 403);
      if (!Number.isInteger(days) || days < 1 || days > 3650) reject("Enter 1–3650 days.");
      await db
        .prepare("INSERT OR REPLACE INTO integrity_retention VALUES(?,?,?,?)")
        .bind(tenant, days, actor, now)
        .run();
    } else if (action === "open") {
      const { first, second } = pair();
      const selected = sources.find((s) => s.source === body.source && s.id === body.reference);
      if (!selected && !(body.source === "Submission" && first))
        reject("Select the originating record.");
      key = await intake(
        db,
        tenant,
        id,
        actor,
        selected?.source ?? "Submission",
        selected?.id ?? first!,
        body.reason,
        first,
        second,
      );
    }
    const list = async () =>
      (
        await db
          .prepare(
            `SELECT c.id,c.source,c.reference,c.opened,c.expires,h.owner,h.stage FROM integrity_cases c JOIN integrity_history h ON h.id=(SELECT max(id) FROM integrity_history WHERE case_id=c.id) WHERE c.assignment=? AND c.expires>? ORDER BY c.opened DESC`,
          )
          .bind(id, now)
          .all<CaseHeader>()
      ).results;
    let cases = await list(),
      detail: CaseDetail | null = null;
    if (key) {
      const record = cases.find((r) => r.id === key);
      if (!record) reject("Case unavailable.", 404);
      const history = async () =>
        (
          await db
            .prepare("SELECT * FROM integrity_history WHERE case_id=? ORDER BY id")
            .bind(key)
            .all<Omit<IntegrityCaseEvent, "snapshot"> & { snapshot: string | null }>()
        ).results.map((r) => ({
          ...r,
          snapshot: r.snapshot ? (JSON.parse(r.snapshot) as IntegrityEvidence) : null,
        }));
      const events = await history(),
        last = events.at(-1)!;
      const audit = (operation: string) =>
        db
          .prepare("INSERT INTO integrity_access(case_id,actor,at,operation) VALUES(?,?,?,?)")
          .bind(key, actor, now, operation)
          .run();
      let first = last.first_attempt,
        second = last.second_attempt;
      const deciding = action === "decide";
      const closed = last.stage === "Closed" || last.stage === "Referred";
      const appeal = last.stage === "Appeal";
      const prior = events.filter((r) => r.action === "Decision" || r.action === "Appeal decision");
      const independent = (person: string) =>
        !events.some(
          (e) =>
            e.actor === person &&
            [
              "Conflict",
              "Decision",
              "Appeal decision",
              "Approved disclosure",
              "Opened",
              "Supervisor referral",
              "Review",
              "Triage",
              "Scope",
            ].includes(e.action),
        );
      if (action === "scope") {
        if (closed || appeal || actor !== last.owner) reject("Cannot change scope.", 403);
        ({ first, second } = pair());
        if (!first) reject("Choose a submission.");
      }
      const current = await evidence(
        env,
        tenant,
        id,
        attempts,
        first,
        second,
        record.source,
        record.reference,
        record.opened,
      );
      const changed = changes(prior.at(-1)?.snapshot ?? undefined, current);
      if (action === "download") {
        const decision = prior.at(-1);
        if (!closed || last.action !== "Approved disclosure" || !decision || changed.length)
          reject("Approval against current evidence required.", 409);
        await audit("Downloaded approved disclosure");
        return new Response(disclosureText(key, decision), {
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "private, no-store",
            "Content-Disposition": 'attachment; filename="review.txt"',
          },
        });
      }
      if (action && action !== "open" && action !== "retention") {
        let stage: Stage = last.stage,
          owner = last.owner,
          label: string,
          snapshot: IntegrityEvidence | null = null;
        const disposition = dispositions.find((v) => v === body.disposition);
        if (action === "appeal" || action === "reassign" || action === "conflict") {
          if (action === "appeal" ? !closed : closed) reject("Invalid case stage.", 409);
          if (actor !== owner && !admin && people.some((p) => p.id === owner))
            reject("Only the owner or administrator can assign.", 403);
          const next = people.find((p) => p.id === body.owner);
          if (
            !next ||
            next.id === owner ||
            events.some((e) => e.action === "Conflict" && e.actor === next.id)
          )
            reject("Choose another active reviewer.");
          if ((appeal || action === "appeal") && (!independent(next.id) || next.id === actor))
            reject("Choose an independent reviewer.", 403);
          if (action === "conflict" && owner !== actor)
            reject("Only the owner can disclose their conflict.", 403);
          owner = next.id;
          if (action === "appeal") stage = "Appeal";
          label =
            action === "conflict"
              ? "Conflict"
              : action === "appeal"
                ? "Appeal opened"
                : "Reassigned";
        } else {
          if (actor !== owner) reject("Assigned reviewer required.", 403);
          if (action === "triage" && stage === "Intake") {
            stage = "Triage";
            label = "Triage";
          } else if (action === "review" && stage === "Triage") {
            stage = "Under review";
            label = "Review";
          } else if (action === "scope") label = "Scope";
          else if (deciding && (stage === "Under review" || appeal) && disposition) {
            if (appeal && !independent(actor)) reject("Independent review required.", 403);
            if (body.checked !== "yes")
              reject("Review exclusions, timing and alternative explanations.");
            label = appeal ? "Appeal decision" : "Decision";
            stage =
              disposition === "Referred for independent investigation" ? "Referred" : "Closed";
            snapshot = current;
          } else if (action === "approve" && closed && !changed.length && body.checked === "yes") {
            label = "Approved disclosure";
          } else reject("Invalid action or changed evidence. Check the case stage.", 409);
        }
        await db
          .prepare(
            "INSERT INTO integrity_history(case_id,actor,at,action,stage,owner,rationale,first_attempt,second_attempt,disposition,snapshot) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
          )
          .bind(
            key,
            actor,
            now,
            label,
            stage,
            owner,
            note(body.reason),
            first,
            second,
            deciding ? disposition! : null,
            snapshot ? JSON.stringify(snapshot) : null,
          )
          .run();
        cases = await list();
      }
      await audit("Viewed case");
      const updated = await history();
      const access = (
        await db
          .prepare(
            "SELECT actor,at,operation FROM integrity_access WHERE case_id=? ORDER BY id DESC",
          )
          .bind(key)
          .all<CaseDetail["access"][number]>()
      ).results;
      detail = {
        record: cases.find((r) => r.id === key)!,
        current,
        history: updated,
        changes: changes(updated.filter((r) => r.snapshot).at(-1)?.snapshot ?? undefined, current),
        access,
      };
    } else if (action && !preview && action !== "retention") reject("Choose a case.");
    return c.json({
      actor,
      admin,
      days: await retention(db, tenant),
      reviewers: people,
      attempts,
      sources,
      cases,
      bursts: receiptBursts(local.map((a) => a.submitted)),
      detail,
      preview,
    } satisfies IntegrityDesk);
  });
}
