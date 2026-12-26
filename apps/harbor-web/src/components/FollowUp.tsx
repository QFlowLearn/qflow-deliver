import { Instructions } from "./session/StudentChecklist";
import type { Work, Worklist } from "@harbor/attempt-protocol";
import { explainDecision } from "@harbor/attempt-protocol";
import { useState, useRef } from "preact/hooks";
import { followUp } from "@/lib/runtime-session";
import "./follow-up.css";

function exportRows(rows: Work[]) {
  const lines = [
    [
      "Student",
      "Learner",
      "Section",
      "Activity",
      "Revision",
      "Requirement",
      "Result",
      "Decision",
      "Standard edition",
      "Recorded by",
      "Action",
      "Released",
      "Status",
      "Recorded",
      "Verifier",
      "Due",
      "Check",
      "Reason",
    ],
    ...rows.flatMap((r) =>
      r.history.map((h) => [
        r.name,
        r.learner,
        r.section,
        h.task.title,
        r.key,
        h.indices.map((i) => i + 1).join(", "),
        h.source.result,
        explainDecision(h.source.decision!),
        h.source.decision!.edition,
        h.actor,
        h.action,
        h.source.released,
        h.status,
        h.at,
        h.owner,
        h.due,
        h.check?.result,
        h.reason,
      ]),
    ),
  ];
  const csv = lines
    .map((line) =>
      line
        .map((x) => {
          const s = x ?? "";
          return '"' + (/^[\s=+@-]/.test(s) ? "'" : "") + s.replaceAll('"', '""') + '"';
        })
        .join(","),
    )
    .join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = "follow-up.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}
function WorkItem({
  row: r,
  data,
  save,
  busy,
}: {
  row: Work;
  data: Worklist;
  save: (body: Record<string, unknown>) => void;
  busy: boolean;
}) {
  const last = r.history.at(-1),
    t = r.task;
  const [day] = useState(() =>
    new Intl.DateTimeFormat("sv-SE", { timeZone: data.zone }).format(new Date()),
  );
  const due = new Date(Date.parse(day) + 86400000 * t.days).toISOString().slice(0, 10);
  const actions = !r.indices.length
    ? r.status === "Withdrawn"
      ? []
      : ["Withdraw"]
    : !last
      ? ["Release", "Defer", "Waive"]
      : r.status === "Reconcile"
        ? ["Reconcile", "Reuse evidence", "Waive"]
        : [
            "Extend",
            "Defer",
            "Waive",
            ...(t.check
              ? ["Record check"]
              : ["Verified", "Needs another attempt", "Unable to observe"]),
            "Reconcile",
            "Reuse evidence",
          ];
  return (
    <details class="follow-row">
      <summary>
        <strong>{r.name}</strong> · {r.section} · {t.title} · {r.status}{" "}
        {last &&
          ![
            "Verified",
            "Waived",
            "Withdrawn",
            "Review withdrawal",
            "Reconcile",
            "Paused",
            "Review check",
          ].includes(r.status) &&
          last.due}{" "}
        {data.owners.find((o) => o.id === last?.owner)?.name}
      </summary>
      {r.source && (
        <p>
          Attempt {r.source.attempt} · {r.source.decision && explainDecision(r.source.decision)} ·{" "}
          {r.source.decision?.edition} · Requirements {r.indices.map((n) => n + 1).join(", ")}
        </p>
      )}
      <h3>Student copy</h3>
      <Instructions task={t} />
      <h3>Faculty criteria</h3>
      <p>
        {t.criteria} · Revision {r.key.slice(0, 12)}
      </p>
      {r.checks.map((c) => (
        <section key={c.id}>
          <strong>
            {c.title} · {c.id}
          </strong>
          {c.attempts.map((a) => (
            <p key={a.attempt}>
              {new Date(a.at).toLocaleString()} · {a.attempt} ·{" "}
              {a.decision ? explainDecision(a.decision) : "Pending"} ·{" "}
              {a.released ? "Released" : "Held"}
            </p>
          ))}
        </section>
      ))}
      {r.history.map((h) => (
        <p key={h.at}>
          {new Date(h.at).toLocaleString()} · {h.actor} · {h.action} · {h.status} · {h.due} ·{" "}
          {h.source.decision?.edition} / {h.source.decision?.revision} · {h.check?.attempt}{" "}
          {h.reason && " · Reason: " + h.reason} {h.note && " · Private: " + h.note}{" "}
          {h.next && " · Student: " + h.next}
        </p>
      ))}
      {!r.source?.released ? (
        <p>Waiting for a released result</p>
      ) : (
        actions.length > 0 && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              save({
                ...Object.fromEntries(new FormData(e.currentTarget)),
                key: r.key,
                learner: r.learner,
                showScores: new FormData(e.currentTarget).has("showScores"),
              });
            }}
          >
            <label>
              Verifier
              <select name="owner" required value={last?.owner ?? ""}>
                <option value="">Choose verifier</option>
                {data.owners.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
            {!data.owners.length && <p role="alert">No authorized verifier</p>}
            {t.check && (
              <label>
                Check assignment
                <select name="assignment" value={last?.assignment ?? ""}>
                  <option value="">Select a check</option>
                  {r.checks.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title} · {c.id}
                    </option>
                  ))}
                </select>
                {!r.checks.length && "No eligible assignment"}
              </label>
            )}
            <label>
              Due by end of day · {data.zone}
              <input type="date" name="due" value={last?.due && last.due >= day ? last.due : due} />
            </label>
            <label>
              Decision
              <select name="action">
                {actions.map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
            </label>
            <label>
              Reason for change
              <input name="reason" />
            </label>
            <label>
              Private note
              <textarea name="note" />
            </label>
            <label>
              Next step for student
              <textarea name="next" />
            </label>
            <label>
              <input type="checkbox" name="showScores" defaultChecked={last?.showScores} /> Include
              missed scores
            </label>
            <button type="submit" class="primary-action" disabled={busy}>
              Publish to {r.name}
            </button>
          </form>
        )
      )}
    </details>
  );
}
export function FollowUp({ assignmentId }: { assignmentId: string }) {
  const dialog = useRef<HTMLDialogElement>(null),
    [data, set] = useState<Worklist>(),
    [message, tell] = useState(""),
    [busy, wait] = useState(false),
    [filter, choose] = useState(""),
    [group, sort] = useState(false);
  async function load(b?: Record<string, unknown>) {
    wait(true);
    tell("");
    try {
      set(await followUp(assignmentId, b));
      tell(b ? "Student record updated" : "");
    } catch (e) {
      tell(String(e));
    } finally {
      wait(false);
    }
  }
  const rows = (data?.rows ?? [])
    .filter((r) => {
      const last = r.history.at(-1);
      return [
        r.name,
        r.section,
        r.task.title,
        r.status,
        last?.due,
        data?.owners.find((o) => o.id === last?.owner)?.name,
      ]
        .join(" ")
        .toLowerCase()
        .includes(filter.toLowerCase());
    })
    .sort((a, b) =>
      group ? a.task.title.localeCompare(b.task.title) : a.name.localeCompare(b.name),
    );
  const active = data?.rows.filter((r) => r.indices.length) ?? [];
  return (
    <>
      <button
        type="button"
        class="secondary-action"
        onClick={() => {
          set(undefined);
          dialog.current?.showModal();
          void load().catch((e) => tell(String(e)));
        }}
      >
        Follow-up
      </button>
      <dialog
        ref={dialog}
        class="exam-review performance-dialog follow-panel"
        aria-label="Follow-up"
      >
        <header>
          <h2>Follow-up</h2>
          <button type="button" class="secondary-action" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </header>
        <p role="status">{busy ? "Loading…" : message}</p>
        {data &&
          (data.plan || data.rows.length ? (
            <>
              <p>
                {data.rostered} rostered · {data.decided} decided ·{" "}
                {new Set(active.map((r) => r.learner)).size} students ·{" "}
                {active.reduce((n, r) => n + r.indices.length, 0)} missed requirements ·{" "}
                {active.length} activities · {active.filter((r) => !r.task.check).length}{" "}
                demonstrations · {data.pending.length} pending {data.pending.join(", ")} ·{" "}
                {data.absent} absent
              </p>
              <label>
                Student, section, activity, owner, due date or status
                <input
                  type="search"
                  value={filter}
                  onInput={(e) => choose(e.currentTarget.value)}
                />
              </label>
              <button type="button" class="secondary-action" onClick={() => sort(!group)}>
                Group by {group ? "student" : "activity"}
              </button>
              <button
                type="button"
                class="secondary-action"
                onClick={() =>
                  void (async () => {
                    try {
                      const fresh = await followUp(assignmentId);
                      exportRows(
                        fresh.rows.filter((f) =>
                          rows.some((r) => r.learner === f.learner && r.key === f.key),
                        ),
                      );
                    } catch (e) {
                      tell(String(e));
                    }
                  })()
                }
              >
                Download history CSV
              </button>
              {rows.map((r) => (
                <WorkItem
                  key={r.learner + r.key + r.history.length}
                  row={r}
                  data={data}
                  save={(body) => void load(body)}
                  busy={busy}
                />
              ))}
            </>
          ) : (
            <p>No follow-up approved for this exam.</p>
          ))}
      </dialog>
    </>
  );
}
