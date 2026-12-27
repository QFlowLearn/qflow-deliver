import type { Checklist, Evidence, RecordEntry, Work, Worklist } from "@harbor/attempt-protocol";
import { readAssignment } from "../routes/assignments";
import { readTargetedLearners } from "../routes/instructor/services/roster-data";
import { LaunchRequestError } from "../launch/create-preview-attempt";
import { proposed, readPlan, revision } from "./follow-up-plan";

async function evidence(db: D1Database, id: string, learner?: string) {
  const data = await db
    .prepare(`SELECT e.actor_id learner,r.id result,r.attempt_id attempt,r.submitted_at at,r.status,
 (SELECT recorded_at FROM standard_decisions WHERE result_id=r.id ORDER BY rowid DESC LIMIT 1) decidedAt,
 (SELECT snapshot FROM standard_decisions WHERE result_id=r.id ORDER BY rowid DESC LIMIT 1) current,
 (SELECT snapshot FROM standard_releases WHERE result_id=r.id ORDER BY rowid DESC LIMIT 1) published,
 (SELECT released_at FROM standard_releases WHERE result_id=r.id ORDER BY rowid DESC LIMIT 1) released
 FROM attempt_results r JOIN attempt_entries e ON e.id=r.attempt_id
 JOIN assignments a ON a.id=r.assignment_id AND a.assessment_version_id=r.assessment_version_id
 WHERE a.id=? AND e.actor_kind='student-learner' AND (? IS NULL OR e.actor_id=?) AND r.status IN ('pending','complete','rescored')
 ORDER BY r.submitted_at DESC,r.finalized_at DESC,r.id DESC`)
    .bind(id, learner ?? null, learner ?? null)
    .all<{
      learner: string;
      result: string;
      attempt: string;
      at: string;
      status: string;
      decidedAt: string | null;
      current: string | null;
      published: string | null;
      released: string;
    }>();
  const byLearner = new Map<string, Evidence[]>();
  for (const { learner, current, published, released, status, ...row } of data.results) {
    const decision = current && status !== "pending" ? JSON.parse(current) : undefined;
    const list = byLearner.get(learner) ?? [];
    list.push({
      ...row,
      decision,
      released:
        decision && decision.state !== "Pending" && current === published ? released : undefined,
    });
    byLearner.set(learner, list);
  }
  return byLearner;
}
function same(a?: Evidence, b?: Evidence) {
  return (
    a?.result === b?.result &&
    a?.decision?.revision === b?.decision?.revision &&
    a?.decision?.edition === b?.decision?.edition
  );
}
export function state(row: Work) {
  const last = row.history.at(-1);
  const current = row.source;
  if (!current?.decision || current.decision.state === "Pending") return "Paused";
  if (!last) return "Proposed";
  if (!row.indices.length) return last.status === "Withdrawn" ? "Withdrawn" : "Review withdrawal";
  if (!same(last.source, current) || last.status === "Withdrawn") return "Reconcile";
  if (last.assignment && last.status !== "Waived") {
    const check = row.checks.find((c) => c.id === last.assignment);
    const latest = check?.attempts[0];
    if (
      !check ||
      (latest && !latest.released) ||
      (last.check && (!same(last.check, latest) || !latest?.released))
    )
      return "Review check";
    if (latest?.released && !last.check)
      return latest.decision?.state === "Meets" ? "Confirm pass" : "Review attempt";
  }
  return last.status;
}
// Present only decisions the current faculty member can initiate. record()
// independently validates the submitted decision and its supporting fields.
export function availableDecisions(row: Work, actor: string) {
  const last = row.history.at(-1);
  if (!row.source?.released || !row.source.decision || row.source.decision.state === "Pending")
    return [];
  if (!row.indices.length) return last && last.status !== "Withdrawn" ? ["Withdraw"] : [];
  const choices = row.checks.filter((c) => !last?.assignment || c.id === last.assignment);
  if (row.task.check && !choices.length) return ["Waive"];
  if (!last) return ["Release", "Defer", "Waive"];
  const latest = choices[0]?.attempts[0];
  const evidence = row.history.findLast((h) =>
    ["Verified", "Unable to observe", "Needs another attempt"].includes(h.status),
  );
  const reuse =
    evidence?.status === "Verified" &&
    (!row.task.check || (evidence.check && latest?.released && same(evidence.check, latest)))
      ? ["Reuse evidence"]
      : [];
  if (state(row) === "Reconcile") return ["Reconcile", ...reuse, "Waive"];
  const outcomes = row.task.check
    ? choices.some((c) => c.attempts[0]?.released)
      ? ["Record check"]
      : []
    : last.owner === actor
      ? ["Verified", "Needs another attempt", "Unable to observe"]
      : [];
  return [...outcomes, "Extend", "Defer", "Waive", "Reconcile", ...reuse];
}

export async function worklist(
  db: D1Database,
  id: string,
  tenant: string,
  visible: readonly string[] | null,
  learner?: string,
): Promise<Worklist> {
  const exam = await readAssignment(db, id);
  const plan = await readPlan(db, exam.assessmentVersionId, id);
  const list: Worklist = {
    plan,
    rows: [],
    owners: [],
    rostered: 0,
    decided: 0,
    absent: 0,
    pending: [],
    zone: exam.policySnapshot.reportingTimezone,
  };
  const events = await db
    .prepare(
      "SELECT learner_id,activity,snapshot FROM follow_up_events WHERE assignment_id=? AND (? IS NULL OR learner_id=?) ORDER BY id",
    )
    .bind(id, learner ?? null, learner ?? null)
    .all<{ learner_id: string; activity: string; snapshot: string }>();
  if (!plan && !events.results.length) return list;
  const roster = (await readTargetedLearners(db, id)).filter(
    (r) => r.tenant_id === tenant && (!learner || r.learner_id === learner),
  );
  list.rostered = roster.length;
  if (!roster.length) return list;
  const scores = await evidence(db, id, learner);
  const sections = await db
    .prepare(
      "SELECT m.learner_id learner,group_concat(s.title,', ') title FROM assignment_section_targets t JOIN sections s ON s.id=t.section_id JOIN section_memberships m ON m.section_id=s.id AND m.status='active' WHERE t.assignment_id=? AND s.tenant_id=? GROUP BY m.learner_id",
    )
    .bind(id, tenant)
    .all<{ learner: string; title: string }>();
  list.owners = (
    await db
      .prepare(
        "SELECT DISTINCT l.id,l.display_name name FROM effective_grading_staff g JOIN harbor_learners l ON l.id=g.learner_id AND l.tenant_id=g.tenant_id WHERE g.tenant_id=? AND (g.role='tenant-administrator' OR (g.role='scorer' AND g.assignment_id=?)) AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>?)",
      )
      .bind(tenant, id, new Date().toISOString())
      .all<{ id: string; name: string }>()
  ).results;
  const cache = new Map<string, string>();
  for (const person of roster) {
    const who = person.learner_id;
    const source = scores.get(who)?.[0];
    if (!source) list.absent++;
    else if (!source.decision || source.decision.state === "Pending")
      list.pending.push(person.display_name);
    else list.decided++;
    const base = {
      learner: who,
      name: person.display_name,
      section: sections.results.find((s) => s.learner === who)?.title ?? "",
      source,
      status: "",
    };
    const rows = new Map<string, Work>();
    for (const event of events.results.filter((e) => e.learner_id === who)) {
      const item: RecordEntry = JSON.parse(event.snapshot);
      const key = event.activity;
      const row = rows.get(key) ?? {
        ...base,
        key,
        history: [] as RecordEntry[],
        task: item.task,
        indices: [],
        checks: [],
      };
      row.history.push(item);
      rows.set(key, row);
    }
    for (const { task, indices } of proposed(plan, source?.decision)) {
      const serialized = JSON.stringify(task);
      const key = cache.get(serialized) ?? (await revision(task));
      cache.set(serialized, key);
      const row = rows.get(key) ?? { ...base, key, history: [], task, indices, checks: [] };
      row.indices = indices;
      rows.set(key, row);
    }
    list.rows.push(...rows.values());
  }
  const versions = [...new Set(list.rows.flatMap((r) => (r.task.check ? [r.task.check] : [])))];
  if (versions.length) {
    const options = await db
      .prepare(
        `SELECT DISTINCT a.id,a.title,a.assessment_version_id version FROM assignments a JOIN qflow_publish_requests q ON q.assessment_version_id=a.assessment_version_id WHERE q.tenant_id=? AND NOT EXISTS(SELECT 1 FROM standard_amendments WHERE assignment_id=a.id) AND a.assessment_version_id IN (SELECT value FROM json_each(?))`,
      )
      .bind(tenant, JSON.stringify(versions))
      .all<{ id: string; title: string; version: string }>();
    for (const option of options.results) {
      if (option.id === id || (visible && !visible.includes(option.id))) continue;
      const eligible = new Set(
        (await readTargetedLearners(db, option.id)).map((p) => p.learner_id),
      );
      const attempts = await evidence(db, option.id, learner);
      for (const row of list.rows)
        if (row.task.check === option.version && eligible.has(row.learner))
          row.checks.push({
            id: option.id,
            title: option.title,
            attempts: attempts.get(row.learner) ?? [],
          });
    }
  }
  for (const row of list.rows) row.status = state(row);
  return list;
}

function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw new LaunchRequestError(409, message);
}
export function record(
  row: Work,
  owners: Worklist["owners"],
  actor: string,
  b: Record<string, unknown>,
  at: string,
  zone: string,
): RecordEntry {
  const { source, task, indices } = row,
    last = row.history.at(-1);
  ensure(
    source?.released && source.decision && source.decision.state !== "Pending",
    "Release the current decision first.",
  );
  const text = (k: string) => (typeof b[k] === "string" ? b[k].trim().slice(0, 1000) : "");
  const action = text("action"),
    reason = text("reason"),
    next = text("next"),
    note = text("note");
  const owner = text("owner") || last?.owner || actor;
  const due = text("due") || last?.due || "";
  const assignment = task.check ? text("assignment") || last?.assignment : undefined;
  const choice = row.checks.find((c) => c.id === assignment);
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(new Date(at));
  let status = action,
    check: Evidence | undefined;
  ensure(
    owners.some((o) => o.id === owner),
    "Choose a current verifier.",
  );
  if (!indices.length) {
    ensure(
      last && last.status !== "Withdrawn" && action === "Withdraw" && reason,
      "Confirm the withdrawal with a reason.",
    );
    status = "Withdrawn";
  } else {
    ensure(
      [
        "Release",
        "Extend",
        "Defer",
        "Waive",
        "Verified",
        "Unable to observe",
        "Needs another attempt",
        "Reconcile",
        "Reuse evidence",
        "Record check",
      ].includes(action),
      "Invalid action.",
    );
    if (!["Release", "Waive", "Defer"].includes(action)) ensure(last, "Release the plan first.");
    if (action === "Release") ensure(!last, "Already recorded.");
    if (row.status === "Reconcile")
      ensure(
        ["Reconcile", "Reuse evidence", "Waive"].includes(action),
        "Reconcile this decision first.",
      );
    if (action !== "Release")
      ensure(
        reason ||
          (!last?.check &&
            last?.status === "Open" &&
            ["Verified", "Unable to observe", "Needs another attempt", "Record check"].includes(
              action,
            )),
        "Enter the reason for this change.",
      );
    if (action === "Waive") status = "Waived";
    else {
      ensure(
        !task.check || (choice && (!last?.assignment || last.assignment === assignment)),
        "Select the approved check for this learner.",
      );
      if (["Verified", "Unable to observe", "Needs another attempt"].includes(action)) {
        ensure(
          !task.check && owner === actor && last?.owner === actor,
          "Only the assigned observer can record this outcome.",
        );
        ensure(action === "Verified" || next, "Provide a next action.");
      } else if (action === "Record check") {
        check = choice?.attempts[0];
        ensure(check?.released, "The latest eligible check is not released.");
        status = check.decision?.state === "Meets" ? "Verified" : "Needs another attempt";
        ensure(status === "Verified" || next, "Provide a next action.");
      } else if (action === "Reuse evidence") {
        const verified = row.history.findLast((e) =>
          ["Verified", "Unable to observe", "Needs another attempt"].includes(e.status),
        );
        ensure(
          verified?.status === "Verified" &&
            (!task.check ||
              (verified.check &&
                choice?.attempts[0]?.released &&
                same(verified.check, choice.attempts[0]))),
          "No matching verified evidence.",
        );
        status = "Verified";
        check = verified.check;
      } else status = action === "Defer" ? "Deferred" : "Open";
      if (status !== "Verified") {
        ensure(
          /^\d{4}-\d\d-\d\d$/.test(due) &&
            Number.isFinite(Date.parse(due)) &&
            new Date(due).toISOString().startsWith(due) &&
            due >= today,
          "Choose a current or future campus date.",
        );
        if (action === "Extend") ensure(last && due > last.due, "Choose a later date.");
      }
    }
  }
  return {
    task,
    source,
    indices,
    at,
    action,
    status,
    actor,
    owner,
    due,
    assignment,
    reason,
    note,
    next,
    check,

    showScores: b.showScores === true,
  };
}

export function disputed(status: string) {
  return [
    "Paused",
    "Review withdrawal",
    "Review check",
    "Reconcile",
    "Confirm pass",
    "Review attempt",
  ].includes(status);
}
// All read paths use the same disposition. A proposed row has no student message.
export function disposition(row: Work) {
  const last = row.history.at(-1)!;
  const review = disputed(state(row));
  const status = review ? "Paused for faculty review" : last.status;
  const group =
    review || status === "Deferred"
      ? ("Paused" as const)
      : ["Verified", "Waived", "Withdrawn"].includes(status)
        ? ("Past" as const)
        : ("Open" as const);
  return { group, status, due: review || group === "Past" ? "" : last.due };
}
export function checklist(rows: Work[], zone: string): Checklist[] {
  return rows.flatMap((row) => {
    const history = row.history;
    const last = history.at(-1);
    if (!last) return [];
    const { title, why, action, resource, contact, verifier, retry } = last.task;
    const attempts = row.checks
      .find((c) => c.id === last.assignment)
      ?.attempts.filter((a) => a.released)
      .map((a) => ({
        at: a.at,
        state: a.decision!.state,
        score: last.showScores
          ? a.decision!.requirements.map((r) => r.earned + "/" + r.maximum).join(", ")
          : undefined,
      }));
    const { status, due } = disposition(row);
    return [
      {
        attempts,
        reasons: last.indices.map((i) => last.source.decision!.requirements[i].label),
        title,
        why,
        action,
        resource,
        contact,
        verifier,
        retry,
        zone,
        status,
        due,
        history: history.map((e, i) => ({
          edition: i + 1,
          due: e.due,
          at: e.at,
          status: e.status,
          next: e.status === "Withdrawn" ? "No further work required" : e.next,
          scores:
            last.showScores && e.showScores
              ? e.indices.map((n) => {
                  const r = e.source.decision!.requirements[n];
                  return r.label + " " + r.earned + "/" + r.maximum + " · " + r.minimum;
                })
              : undefined,
          check: e.check?.decision?.state,
        })),
      },
    ];
  });
}
