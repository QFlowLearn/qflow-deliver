import { useEffect, useState } from "preact/hooks";
import {
  symptoms,
  teams,
  urgencies,
  type SupportQueue,
  type SupportDetail,
  type QueueCase,
} from "@harbor/attempt-protocol";
import { deskRequest } from "@/lib/runtime-session";
import { downloadBlobFile } from "@/lib/harbor-runtime/downloads";
import { SupportPractice } from "./SupportPractice";
import "./institution.css";
import "./support.css";

const date = (at: string) => new Date(at).toLocaleString();
const duration = (ms: number | null) =>
  ms === null ? "—" : ms < 60000 ? Math.floor(ms / 1000) + " sec" : Math.floor(ms / 60000) + " min";
const entries = (form: HTMLFormElement) => Object.fromEntries(new FormData(form));
function options(items: readonly string[]) {
  return items.map((s) => <option key={s}>{s}</option>);
}
type Run = (action: string, body?: Record<string, unknown>) => void;

export function SupportDesk() {
  const [q, set] = useState<SupportQueue>(),
    [detail, open] = useState<SupportDetail>();
  const [page, show] = useState("Queue"),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [notice, tell] = useState("");
  const [now, clock] = useState(() => Date.now());
  const run: Run = (action, body) => {
    perform(action, body).catch((e) => fail(String(e)));
  };
  async function perform(action: string, body: Record<string, unknown> = {}) {
    wait(true);
    fail("");
    tell("");
    try {
      let id = typeof body.id === "string" ? body.id : "";
      if (action === "export") {
        const bundle = await deskRequest({ action, id });
        downloadBlobFile({
          filename: "support-" + id + ".json",
          blob: new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" }),
        });
        tell("Download recorded");
      } else if (action !== "detail" && action !== "queue") {
        const result = await deskRequest<{ id?: string }>({ action, ...body });
        id = result.id ?? id;
        tell(action === "assist" ? "Received · " + id : "Saved");
      }
      const queue = await deskRequest<SupportQueue>({ action: "queue" });
      set(queue);
      clock(Date.now());
      open(id ? await deskRequest<SupportDetail>({ action: "detail", id }) : undefined);
      if (id) show("Queue");
    } catch (e) {
      fail(String(e));
      if (action === "queue" || action === "detail") {
        set(undefined);
        open(undefined);
      }
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    const ticket = new URLSearchParams(location.search).get("case");
    run("queue", ticket ? { id: ticket } : {});
  }, []);
  const tabs = ["Queue", "Assisted intake", "Practice", ...(q?.admin ? ["Settings"] : [])];
  return (
    <section class="campus support">
      <div class="campus-title">
        <h1>Support desk</h1>
        {new URLSearchParams(location.search).has("examDay") && (
          <a href={"/institution" + location.search}>Return to exam day</a>
        )}
        <button
          type="button"
          disabled={busy}
          class="secondary-action"
          onClick={() => run("queue", { id: detail?.ticket.id })}
        >
          Refresh
        </button>
      </div>
      {q && (
        <nav aria-label="Support" class="exam-tasks">
          {tabs.map((t) => (
            <button
              type="button"
              key={t}
              disabled={busy}
              aria-current={page === t ? "page" : undefined}
              onClick={() => {
                show(t);
                open(undefined);
                fail("");
                tell("");
              }}
            >
              {t}
            </button>
          ))}
        </nav>
      )}
      {error && <p role="alert">{error}</p>}
      <div role="status">{busy ? "Updating…" : notice}</div>
      {q && (
        <fieldset disabled={busy}>
          {page === "Practice" ? (
            <SupportPractice />
          ) : page === "Queue" ? (
            detail ? (
              <CaseView
                key={detail.ticket.id + detail.events.length}
                d={detail}
                q={q}
                run={run}
                back={() => open(undefined)}
              />
            ) : (
              <Queue q={q} run={run} now={now} />
            )
          ) : page === "Settings" ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                run("settings", entries(e.currentTarget));
              }}
            >
              <h2>Campus coverage</h2>
              <label>
                Team and hours
                <input
                  name="coverage"
                  required
                  maxLength={120}
                  defaultValue={q.settings.coverage}
                />
              </label>
              <div class="campus-fields">
                <label>
                  Response target (minutes)
                  <input
                    type="number"
                    min="1"
                    max="1440"
                    name="target"
                    defaultValue={q.settings.target}
                    required
                  />
                </label>
                <label>
                  Keep closed cases (days)
                  <input
                    type="number"
                    min="1"
                    max="3650"
                    name="retention"
                    defaultValue={q.settings.retention}
                    required
                  />
                </label>
              </div>
              <div class="card-actions">
                <button type="submit" class="primary-action">
                  Save settings
                </button>
                <button
                  type="button"
                  class="secondary-action"
                  onClick={() => {
                    if (
                      confirm(
                        "Remove closed cases and download records older than " +
                          q.settings.retention +
                          " days?",
                      )
                    )
                      run("purge");
                  }}
                >
                  Remove expired records
                </button>
              </div>
            </form>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                run("assist", entries(e.currentTarget));
              }}
            >
              <h2>Assisted intake</h2>
              <label>
                Student ID or email
                <input name="learner" required autoComplete="off" />
              </label>
              <label>
                Exam
                <select name="assignment" required={!q.admin}>
                  {q.admin && <option value="">General help</option>}
                  {q.exams.map((x) => (
                    <option key={x.id} value={x.id}>
                      {q.schools.find((s) => s.id === x.school)?.name} · {x.name}
                    </option>
                  ))}
                </select>
              </label>
              <div class="campus-fields">
                <label>
                  Problem<select name="symptom">{options(symptoms)}</select>
                </label>
                <label>
                  Urgency
                  <select name="urgency" defaultValue="Blocked start">
                    {options(urgencies)}
                  </select>
                </label>
              </div>
              <button type="submit" class="primary-action">
                Record request
              </button>
            </form>
          )}
        </fieldset>
      )}
    </section>
  );
}

function Queue({ q, run, now }: { q: SupportQueue; run: Run; now: number }) {
  const [filters, set] = useState<Record<string, string>>({ status: "Open" });
  const age = (at: string) => now - Date.parse(at);
  const overdue = (t: QueueCase) => !!t.handoff && age(t.handoff) >= q.settings.target * 60000;
  const active = q.cases.filter((t) => !t.resolved);
  const rows = q.cases.filter((t) =>
    Object.entries(filters).every(([k, v]) => {
      if (!v) return true;
      if (k === "status")
        return v === "Open"
          ? !t.resolved
          : v === "Closed"
            ? !!t.resolved
            : v === "Overdue handoff"
              ? overdue(t)
              : !t.owner && !t.resolved;
      if (k === "wait") return !!t.waiting && age(t.waiting) >= Number(v) * 60000;
      if (k === "search")
        return [t.name, t.id, t.incident, t.team].join(" ").toLowerCase().includes(v.toLowerCase());
      return t[k as keyof QueueCase] === v;
    }),
  );
  function filter(k: string, title: string, choices: { id: string; name: string }[]) {
    return (
      <label>
        {title}
        <select
          value={filters[k] ?? ""}
          onChange={(e) => set({ ...filters, [k]: e.currentTarget.value })}
        >
          <option value="">All</option>
          {choices.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </label>
    );
  }
  const list = (values: readonly string[]) =>
    [...new Set(values)].filter(Boolean).map((id) => ({ id, name: id }));
  return (
    <div class="desk-panel">
      <div class="campus-title">
        <h2>{active.length} open</h2>
        <span>
          {q.settings.coverage} · Target {q.settings.target} min
        </span>
      </div>
      <p>
        {active.filter((t) => !t.owner).length} unassigned · {active.filter(overdue).length} overdue
        handoffs ·{" "}
        {new Set(active.flatMap((t) => (t.incident && !t.recovered ? [t.incident] : []))).size}{" "}
        active incidents
      </p>
      <div class="campus-fields">
        <label>
          Search
          <input
            type="search"
            placeholder="Student, case or team"
            onInput={(e) => set({ ...filters, search: e.currentTarget.value })}
          />
        </label>
        {filter("status", "Status", list(["Open", "Closed", "Unassigned", "Overdue handoff"]))}
        {filter("urgency", "Urgency", list(urgencies))}
      </div>
      <details>
        <summary>More filters</summary>
        <div class="campus-fields">
          {filter("school", "School", q.schools)}
          {filter("assignment", "Sitting", [
            ...new Map(
              q.cases
                .filter((t) => t.assignment)
                .map((t) => [t.assignment, { id: t.assignment!, name: t.exam }]),
            ).values(),
          ])}
          {filter("room", "Room", list(q.cases.map((t) => t.room)))}
          {filter("symptom", "Problem", list(symptoms))}
          {filter("owner", "Owner", [...new Map(q.agents.map((a) => [a.id, a])).values()])}
          {filter("wait", "Minutes waiting", list(["1", "5", "10", "30", "60"]))}
        </div>
      </details>
      {!rows.length ? (
        <p>No matching cases</p>
      ) : (
        rows.map((t) => (
          <button
            type="button"
            class="desk-row"
            key={t.id}
            onClick={() => run("detail", { id: t.id })}
          >
            <span>
              <strong>{t.name}</strong>
              <small>{t.id}</small>
            </span>
            <span>
              {t.exam ?? "General help"}
              <small>
                {t.room} {t.incident && " · " + t.incident}
              </small>
            </span>
            <span>
              {t.symptom}
              <small>{t.urgency}</small>
            </span>
            <span>
              {t.team}
              <small>
                {q.agents.find((a) => a.id === t.owner)?.name ?? t.owner ?? "Unassigned"}
              </small>
            </span>
            <span>
              {t.resolved
                ? "Closed"
                : overdue(t)
                  ? "Overdue handoff"
                  : t.waiting
                    ? duration(age(t.waiting)) + " waiting"
                    : "In progress"}
            </span>
          </button>
        ))
      )}
    </div>
  );
}

function CaseView({
  q,
  d,
  run,
  back,
}: {
  q: SupportQueue;
  d: SupportDetail;
  run: Run;
  back: () => void;
}) {
  const t = d.ticket,
    id = t.id;
  const [action, select] = useState("reply");
  const related = q.cases.filter(
    (x) =>
      t.assignment &&
      x.assignment === t.assignment &&
      x.room === t.room &&
      x.school === t.school &&
      !x.resolved &&
      !x.incident &&
      x.id !== id,
  );
  const incident = t.incident && !t.recovered;
  const members = q.cases.filter((x) => x.incident === t.incident && !x.resolved);
  const m = d.metrics;
  useEffect(() => {
    document.getElementById("case-title")?.focus();
  }, [id]);
  return (
    <div class="desk-panel">
      <div class="card-actions">
        <button type="button" class="text-action" onClick={back}>
          Back to queue
        </button>
        <button type="button" class="secondary-action" onClick={() => run("export", { id })}>
          Download redacted bundle
        </button>
      </div>
      <div class="campus-title">
        <h2 id="case-title" tabIndex={-1}>
          {t.name} · {t.symptom}
        </h2>
        <span>
          {id} · {t.resolved ? "Closed" : t.urgency}
        </span>
      </div>
      <p>
        {t.exam ?? "General help"} · {t.room} · {t.team} ·{" "}
        {q.agents.find((a) => a.id === t.owner)?.name ?? t.owner ?? "Unassigned"}
      </p>
      {!t.resolved && (
        <div class="card-actions">
          <button type="button" class="secondary-action" onClick={() => run("accept", { id })}>
            Take case
          </button>
          {t.urgency !== "Routine" && (
            <button type="button" class="secondary-action" onClick={() => run("unblock", { id })}>
              Mark student unblocked
            </button>
          )}
        </div>
      )}
      <div class="desk-columns">
        <div>
          <h3>Diagnostics</h3>
          <dl>
            {d.signals.map((s, i) => (
              <div key={i}>
                <dt>{s.label}</dt>
                <dd>
                  {s.value}
                  {s.at && <small>{date(s.at)}</small>}
                </dd>
              </div>
            ))}
          </dl>
          {d.audit.length > 0 && (
            <details>
              <summary>Authorized interventions</summary>
              {d.audit.map((a) => (
                <p key={a.id}>
                  {date(a.at)} · {a.action} · {a.actor} · {a.id}
                </p>
              ))}
            </details>
          )}
          <details>
            <summary>Response times</summary>
            <p>First reply · {duration(m.first)}</p>
            <p>Blocked · {duration(m.blocked)}</p>
            <p>Resolution · {duration(m.resolution)}</p>
            <p>Handoff · {duration(m.handoff)}</p>
            <p>Reopened · {m.reopened}</p>
          </details>
          <details>
            <summary>Bundle access ({d.exports.length})</summary>
            {d.exports.map((x, i) => (
              <p key={i}>
                {date(x.at)} · {x.actor}
              </p>
            ))}
          </details>
        </div>
        <div>
          <h3>Timeline</h3>
          {d.events.map((e, i) => (
            <div class="desk-event" key={i}>
              <strong>{e.kind}</strong>
              <small>
                {date(e.at)} ·{" "}
                {q.agents.find((a) => a.id === e.actor)?.name ??
                  (e.actor === t.learner ? t.name : e.actor)}
              </small>
              <p>{e.detail}</p>
            </div>
          ))}
          {!t.resolved && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                run(action, { ...entries(e.currentTarget), id });
              }}
            >
              <label>
                Action
                <select value={action} onChange={(e) => select(e.currentTarget.value)}>
                  <option value="reply">Reply to student</option>
                  <option value="note">Private note</option>
                  <option value="handoff">Hand off or escalate</option>
                  {incident && (
                    <option value="broadcast">Message {members.length} open cases</option>
                  )}
                  <option value="resolve">Reply and resolve</option>
                </select>
              </label>
              {action === "handoff" && (
                <>
                  <label>
                    Team
                    <select name="team" defaultValue={t.team}>
                      {options(teams)}
                    </select>
                  </label>
                  <label>
                    Owner
                    <select name="owner">
                      <option value="">Unassigned</option>
                      {q.agents
                        .filter((a) => !a.school || a.school === t.school)
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                    </select>
                  </label>
                </>
              )}
              <label>
                {action === "note" || action === "handoff"
                  ? "Private context"
                  : "Student-visible message"}
                <textarea key={action} required name="text" maxLength={500} />
              </label>
              <button type="submit" class="primary-action">
                {
                  {
                    reply: "Send reply",
                    note: "Save note",
                    handoff: "Hand off",
                    resolve: "Send and resolve",
                    broadcast: "Send room update",
                  }[action]
                }
              </button>
            </form>
          )}
        </div>
      </div>
      {incident ? (
        <div class="card-actions">
          <strong>
            Incident {t.incident} · {members.length} open cases
          </strong>
          <button type="button" class="secondary-action" onClick={() => run("recover", { id })}>
            Mark room recovered
          </button>
        </div>
      ) : (
        !t.incident &&
        !t.resolved &&
        related.length > 0 && (
          <details>
            <summary>Link room incident · {related.length} other cases</summary>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                run("group", { id, ids: new FormData(e.currentTarget).getAll("ids") });
              }}
            >
              {related.map((r) => (
                <label key={r.id}>
                  <span>
                    <input type="checkbox" name="ids" value={r.id} /> {r.name} · {r.symptom} ·{" "}
                    {date(r.opened)}
                  </span>
                </label>
              ))}
              <button type="submit" class="secondary-action">
                Link selected cases
              </button>
            </form>
          </details>
        )
      )}
    </div>
  );
}
