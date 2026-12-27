import { MyFollowUp } from "./MyFollowUp";
import { downloadTextFile } from "@/lib/harbor-runtime/downloads";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import {
  advisingActions,
  explainDecision,
  pointsLabel,
  type Rule,
  type Queue,
  type AdvisingHome,
  type StudentCase,
  type Reason,
  type Instructions,
  type AdvisingSource,
  type Person,
} from "@harbor/attempt-protocol";
import { advisingRequest } from "@/lib/runtime-session";
import "../styles/components/advising.css";

function StudentMessage({ task }: { task: Pick<Instructions, "instructions" | "due" | "plan"> }) {
  return (
    <article class="advice-message">
      <h3>Follow-up due {task.due}</h3>
      <p>{task.instructions}</p>
      {task.plan && (
        <a href={task.plan.url} target="_blank" rel="noreferrer">
          {task.plan.title}
        </a>
      )}
    </article>
  );
}
export function Advising({ actor }: { actor: string }) {
  const [home, setHome] = useState<AdvisingHome>();
  const [error, fail] = useState("");
  const [program, choose] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  async function load(id?: number) {
    try {
      fail("");
      setHome(await advisingRequest<AdvisingHome>({ action: id ? "complete" : "home", id }));
    } catch (e) {
      fail(String(e));
    }
  }
  useEffect(() => {
    return void load();
  }, []);
  const grant = home?.programs.find((g) => g.id === program);
  if (error)
    return (
      <div role="alert">
        {error}{" "}
        <button type="button" class="secondary-action" onClick={() => void load()}>
          Retry advising
        </button>
      </div>
    );
  if (!home || (!home.programs.length && !home.tasks.length && !home.followUp?.length)) return null;
  return (
    <section class="advice-home" aria-label="Advising">
      <MyFollowUp tasks={home.followUp ?? []} refresh={() => void load()} />
      {home.tasks.map((t) => (
        <section key={t.id}>
          <StudentMessage task={t} />
          {t.completed ? (
            <p role="status">Reported complete on {t.completed.slice(0, 10)}</p>
          ) : (
            <button type="button" class="primary-action" onClick={() => void load(t.id)}>
              Report completion
            </button>
          )}
        </section>
      ))}
      {home.programs.map((g) => (
        <button
          type="button"
          class="secondary-action"
          key={g.id}
          onClick={() => {
            choose(g.id);
            dialog.current?.showModal();
          }}
        >
          Advising · {g.name}
        </button>
      ))}
      <dialog
        class="exam-review advice"
        aria-label="Advising"
        ref={dialog}
        onClose={() => choose("")}
      >
        <header>
          <h2>{grant?.name} · Advising</h2>
          <button type="button" class="secondary-action" onClick={() => dialog.current?.close()}>
            Close advising
          </button>
        </header>
        {grant && <Workspace actor={actor} program={program} lead={grant.role === "lead"} />}
      </dialog>
    </section>
  );
}

function Reasons({ reasons }: { reasons: Reason[] }) {
  return (
    <>
      {reasons.map((r) => (
        <p key={r.description + (r.plan?.id ?? "")}>
          <strong>{r.description}</strong>
          {r.plan && (
            <small>
              {r.plan.exam?.course} {r.plan.title} · due {r.plan.due} {r.plan.exam?.zone}
            </small>
          )}
          {r.evidence.map((e) => (
            <small key={e.result}>
              {e.date.slice(0, 10)} · {e.title} ·{" "}
              {pointsLabel(r.rule.kind === "Competency" ? e.skills[r.rule.competency] : e.total)} ·
              revision {e.revision}
              {r.rule.kind === "Standard" && e.decision
                ? " · " + explainDecision(e.decision) + " · " + e.decision.edition
                : ""}
            </small>
          ))}
        </p>
      ))}
    </>
  );
}
const initial: Rule = {
  kind: "Standard",
  days: 180,
  count: 2,
  minimum: 1,
  missing: "Break",
  competency: "",
  threshold: 80,
};
type Run = (action: string, body?: Record<string, unknown>) => Promise<boolean>;
function Rules({ data, run, program }: { data: Queue; run: Run; program: string }) {
  const [rule, set] = useState<Rule>({ ...initial, competency: data.skills[0]?.id ?? "" });
  const [preview, show] = useState<(Person & { reasons: Reason[] })[]>();
  const [error, fail] = useState("");
  function change(p: Partial<Rule>) {
    show(undefined);
    set({ ...rule, ...p });
  }
  function number(k: "days" | "threshold" | "count" | "minimum", label: string) {
    return (
      <label>
        {label}
        <input
          type="number"
          min="1"
          value={rule[k]}
          onInput={(e) => change({ [k]: e.currentTarget.valueAsNumber })}
        />
      </label>
    );
  }
  async function test() {
    try {
      fail("");
      show(await advisingRequest({ action: "preview", program, rule }));
    } catch (e) {
      fail(String(e));
    }
  }
  return (
    <details>
      <summary>Program rules ({data.rules.length})</summary>
      {data.rules.map((r) => (
        <p key={r.id}>
          {r.description}{" "}
          <button
            type="button"
            class="secondary-action"
            onClick={() => void run("retire", { id: r.id })}
          >
            Disable
          </button>
        </p>
      ))}
      <div class="advice-fields">
        <label>
          Rule
          <select
            value={rule.kind}
            onChange={(e) => change({ kind: e.currentTarget.value as Rule["kind"] })}
          >
            <option value="Standard">Missed standards</option>
            <option value="Competency" disabled={!data.skills.length}>
              Low competency attainment
            </option>
            <option value="Overdue">Overdue plan</option>
          </select>
        </label>
        {number("days", rule.kind === "Overdue" ? "Days overdue" : "Window in days")}
        {rule.kind !== "Overdue" && (
          <>
            {number("count", "Consecutive observations")}
            {number("minimum", "Minimum scored items")}
            <label>
              Missing or insufficient
              <select
                value={rule.missing}
                onChange={(e) => change({ missing: e.currentTarget.value as Rule["missing"] })}
              >
                <option>Break</option>
                <option>Skip</option>
              </select>
            </label>
          </>
        )}
        {rule.kind === "Competency" && (
          <>
            <label>
              Competency
              <select
                value={rule.competency}
                onChange={(e) => change({ competency: e.currentTarget.value })}
              >
                {data.skills.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            {number("threshold", "Below (%)")}
          </>
        )}
      </div>
      <button type="button" class="secondary-action" onClick={() => void test()}>
        Preview rule
      </button>
      {error && <p role="alert">{error}</p>}
      {preview && (
        <section>
          <p role="status">
            {preview.length} of {data.students.length} students match
          </p>
          {preview.map((s) => (
            <div key={s.id}>
              <strong>
                {s.name} · {s.id}
              </strong>
              <Reasons reasons={s.reasons} />
            </div>
          ))}
          <button
            type="button"
            class="primary-action"
            onClick={() =>
              void run("enable", { rule }).then((ok) => {
                if (ok) show(undefined);
              })
            }
          >
            Enable rule
          </button>
        </section>
      )}
    </details>
  );
}
function Workspace({ actor, program, lead }: { actor: string; program: string; lead: boolean }) {
  const [data, set] = useState<Queue>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [selected, open] = useState("");
  const [view, filter] = useState("Queue");
  const [search, find] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const run = useCallback(
    async (action: string, body?: Record<string, unknown>) => {
      wait(true);
      fail("");
      try {
        if (action !== "queue") await advisingRequest({ program, action, ...body });
        set(await advisingRequest<Queue>({ program, action: "queue" }));
        return true;
      } catch (e) {
        fail(String(e));
        return false;
      } finally {
        wait(false);
      }
    },
    [program],
  );
  useEffect(() => {
    return void run("queue");
  }, [run]);
  useEffect(() => {
    heading.current?.focus();
  }, [selected]);
  async function download() {
    try {
      const { csv } = await advisingRequest<{ csv: string }>({ program, action: "export" });
      downloadTextFile({
        filename: "advising-queue.csv",
        contentType: "text/csv;charset=utf-8",
        content: csv,
      });
    } catch (e) {
      fail(String(e));
    }
  }
  const student = data?.students.find((s) => s.id === selected);
  const rows = data?.students.filter(
    (s) =>
      (view === "All students" ||
        (view === "Closed" || view === "Resolved"
          ? s.status === view
          : !["Closed", "Monitoring", "Resolved"].includes(s.status))) &&
      (s.name + " " + s.id).toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <fieldset disabled={busy} class="exam-detail">
      {error && <p role="alert">{error}</p>}
      {data && rows ? (
        student ? (
          <>
            <button type="button" class="secondary-action" onClick={() => open("")}>
              Back to queue
            </button>
            <h3 tabIndex={-1} ref={heading}>
              {student.name} · {student.id}
            </h3>
            <Case
              key={student.id}
              student={student}
              data={data}
              actor={actor}
              run={run}
              program={program}
            />
          </>
        ) : (
          <>
            {lead && <Rules data={data} program={program} run={run} />}
            {lead && !!data.legacy?.length && (
              <details>
                <summary>Review manual plans ({data.legacy.length})</summary>
                {data.legacy.map(({ learner, name, plan, status, candidates }) => (
                  <form
                    key={JSON.stringify([learner, plan.id])}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const target = new FormData(e.currentTarget).get("target");
                      return void run("linkPlan", { learner, plan: plan.id, target });
                    }}
                  >
                    <strong>
                      {status} · {name} · {plan.title}
                    </strong>
                    <span>
                      {learner} · {plan.id} · {plan.due}
                    </span>
                    <a target="_blank" rel="noreferrer" href={plan.url}>
                      Original plan
                    </a>
                    {!!candidates.length && (
                      <>
                        <label>
                          Released activity
                          <select name="target" required>
                            <option value="">Choose an activity</option>
                            {candidates.map((t) => (
                              <option value={t.id} key={t.id}>
                                {t.match ? "Match · " : ""}
                                {t.course} · {t.title} · {t.due} · {t.id}
                              </option>
                            ))}
                          </select>
                        </label>
                        <button type="submit" class="secondary-action">
                          Replace manual tracking
                        </button>
                      </>
                    )}
                  </form>
                ))}
              </details>
            )}
            <div class="advice-fields">
              <label>
                View
                <select value={view} onChange={(e) => filter(e.currentTarget.value)}>
                  <option>Queue</option>
                  <option>All students</option>
                  <option>Closed</option>
                  <option>Resolved</option>
                </select>
              </label>
              <label>
                Find student
                <input type="search" value={search} onInput={(e) => find(e.currentTarget.value)} />
              </label>
              <button type="button" class="secondary-action" onClick={() => void download()}>
                Export open queue
              </button>
              <button type="button" class="secondary-action" onClick={() => void run("queue")}>
                Refresh
              </button>
            </div>
            <h3 ref={heading} tabIndex={-1}>
              {view} ({rows.length})
            </h3>
            <div class="advice-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Reasons</th>
                    <th>Owner / due</th>
                    <th>Status / last action</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((s) => {
                    const last = s.history[0];
                    return (
                      <tr key={s.id}>
                        <td>
                          <button type="button" class="secondary-action" onClick={() => open(s.id)}>
                            {s.name}
                          </button>
                          <small>{s.id}</small>
                        </td>
                        <td>
                          {s.reasons.map((r) => (
                            <p key={r.description + (r.plan?.id ?? "")}>
                              {r.description} {r.plan?.exam?.course} {r.plan?.title} {r.plan?.due}{" "}
                              {r.plan?.exam?.zone}
                            </p>
                          ))}
                          {!s.reasons.length && last ? "No current match" : null}
                        </td>
                        <td>
                          {last
                            ? (data.staff.find((a) => a.id === last.owner)?.name ?? last.owner)
                            : "Unassigned"}
                          <small>{last?.due}</small>
                        </td>
                        <td>
                          {s.status === "Resolved" ? "Evidence resolved" : s.status}
                          {last && (
                            <small>
                              {last.action} · {last.created.slice(0, 10)}
                            </small>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )
      ) : (
        <p role="status">Loading…</p>
      )}
    </fieldset>
  );
}
function Case({
  student: s,
  data,
  actor,
  run,
  program,
}: {
  student: StudentCase;
  data: Queue;
  actor: string;
  run: Run;
  program: string;
}) {
  const last = s.history[0];
  const [owner, assign] = useState(last?.owner ?? actor);
  const [due, schedule] = useState(last?.due ?? "");
  const [note, write] = useState("");
  const [action, select] = useState<string>("Acknowledge");
  const [instructions, draft] = useState("");
  const [plan, link] = useState("");
  const [preview, show] = useState(false);
  const [saved, confirm] = useState("");
  const [source, read] = useState<AdvisingSource>();
  const [error, fail] = useState("");
  const staff = (id: string) => data.staff.find((a) => a.id === id)?.name ?? id;
  const selected = s.plans.find((p) => p.id === plan) ?? null;
  async function submit() {
    if (action === "Release" && !preview) {
      show(true);
      return;
    }
    if (await run(action, { learner: s.id, owner, due, note, plan, instructions })) {
      confirm(action === "Release" ? "Instructions released" : "Action recorded");
      write("");
      draft("");
      link("");
      show(false);
      select("Acknowledge");
    }
  }
  async function detail(result: string) {
    try {
      fail("");
      read(
        await advisingRequest<AdvisingSource>({ program, action: "source", learner: s.id, result }),
      );
    } catch (e) {
      fail(String(e));
    }
  }
  return (
    <>
      <p>
        {s.status} {last && " · " + staff(last.owner) + " · due " + last.due}
      </p>
      {last && JSON.stringify(last.evidence) !== JSON.stringify(s.reasons) && (
        <p role="status">Evidence changed since the last action. Review the history below.</p>
      )}
      <Reasons reasons={s.reasons} />
      <h4>Assessment timeline</h4>
      <div class="advice-scroll">
        <table>
          <thead>
            <tr>
              <th>Date / result</th>
              <th>Exam</th>
              <th>Released standard</th>
              <th>Competencies</th>
            </tr>
          </thead>
          <tbody>
            {s.timeline.map((p) => (
              <tr key={p.result ?? p.assignment}>
                <td>
                  {p.date.slice(0, 10)}
                  <br />
                  {p.result ? (
                    <button
                      type="button"
                      class="secondary-action"
                      onClick={() => void detail(p.result!)}
                    >
                      {p.title} · revision {p.revision}
                    </button>
                  ) : (
                    p.title
                  )}
                  {p.makeup ? " · Makeup" : ""}
                </td>
                <td>
                  {p.status}
                  <small>{pointsLabel(p.total)}</small>
                </td>
                <td>
                  {p.decision ? (
                    <>
                      {explainDecision(p.decision)}
                      <small>
                        {p.decision.edition} · {p.released?.slice(0, 10)}
                      </small>
                    </>
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  {Object.entries(p.skills).map(([id, p]) => (
                    <p key={id}>
                      {data.skills.find((k) => k.id === id)?.name ?? id}
                      <small>{pointsLabel(p)}</small>
                    </p>
                  ))}
                  {data.rules
                    .filter(
                      (r) =>
                        r.rule.kind === "Competency" &&
                        p.status === "Released" &&
                        (p.skills[r.rule.competency]?.items ?? 0) < r.rule.minimum,
                    )
                    .map((r) => (
                      <small key={r.id}>Insufficient evidence · {r.description}</small>
                    ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {error && <p role="alert">{error}</p>}
      {source && (
        <section role="status">
          <h4>
            {source.title} · {source.result}
          </h4>
          {source.assignment} · {source.date} · revision {source.revision} ·{" "}
          {pointsLabel(source.total)} {source.decision && explainDecision(source.decision)}
          <ol>
            {source.scores.map((i, index) => (
              <li key={index}>
                Item {i.position ?? index + 1} ·{" "}
                {i.possible === 0
                  ? "Excluded"
                  : i.earned === null || i.possible === null
                    ? "Missing"
                    : i.earned + "/" + i.possible}
              </li>
            ))}
          </ol>
        </section>
      )}
      {s.plans.map((p) =>
        p.exam ? (
          <details key={p.id} class="advice-exam">
            <summary>
              {p.exam.course} · {p.title} · {p.exam.status}{" "}
              {p.due && " · Due " + p.due + " " + p.exam.zone}
            </summary>
            <p>{p.exam.requirements.join(" · ")}</p>
            {p.exam.review && (
              <p>
                {p.exam.review.reason}{" "}
                {p.exam.review.at && " · " + new Date(p.exam.review.at).toLocaleString()}
              </p>
            )}
            {p.exam.acknowledged && (
              <p>Instructions acknowledged {new Date(p.exam.acknowledged).toLocaleString()}</p>
            )}
            <ol>
              {p.exam.changes.map((change, i) => (
                <li key={i}>
                  {new Date(change.at).toLocaleString()} · {change.action} · {change.status}
                  {change.due && " · Due " + change.due}{" "}
                  {change.check && " · Check " + change.check}
                </li>
              ))}
            </ol>
            <small>
              Decision {p.exam.edition} · Activity {p.exam.activity}
            </small>
          </details>
        ) : (
          <p key={p.id}>
            <a href={p.url} target="_blank" rel="noreferrer">
              {p.title}
            </a>{" "}
            · {p.verified ? "Verified " + p.verified : "Due " + p.due}
          </p>
        ),
      )}
      <h4>Record an action</h4>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          return void submit();
        }}
        onInput={() => {
          show(false);
          confirm("");
        }}
      >
        <div class="advice-fields">
          <label>
            Action
            <select
              value={action}
              onChange={(e) => {
                select(e.currentTarget.value);
                show(false);
              }}
            >
              {advisingActions.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </label>
          <label>
            Owner
            <select value={owner} onChange={(e) => assign(e.currentTarget.value)}>
              {data.staff.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {a.id}
                </option>
              ))}
            </select>
          </label>
          <label>
            Due date
            <input
              required
              type="date"
              value={due}
              onInput={(e) => schedule(e.currentTarget.value)}
            />
          </label>
          {s.plans.some((p) => !p.exam && !p.verified) && (
            <label>
              Existing plan
              <select
                value={plan}
                onChange={(e) => {
                  link(e.currentTarget.value);
                  show(false);
                }}
              >
                <option value="">None</option>
                {s.plans
                  .filter((p) => !p.exam && !p.verified)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
              </select>
            </label>
          )}
        </div>
        <label>
          {action === "Close" ? "Outcome" : action === "Refer" ? "Referral" : "Staff note"} · staff
          only
          <textarea
            maxLength={4000}
            required={action === "Close" || action === "Refer"}
            value={note}
            onInput={(e) => write(e.currentTarget.value)}
          />
        </label>
        {action === "Release" && (
          <>
            <label>
              Student instructions
              <textarea
                required
                maxLength={4000}
                value={instructions}
                onInput={(e) => draft(e.currentTarget.value)}
              />
            </label>
            {preview && (
              <section aria-label="Student preview">
                <StudentMessage task={{ instructions, due, plan: selected }} />
              </section>
            )}
          </>
        )}
        <button type="submit" class="primary-action">
          {action === "Release"
            ? preview
              ? "Release instructions"
              : "Preview instructions"
            : "Save action"}
        </button>
        {saved && <p role="status">{saved}</p>}
      </form>
      <h4>Case history</h4>
      {s.history.map((e) => (
        <article key={e.id}>
          <strong>
            {e.action} · {e.created.slice(0, 10)} · {staff(e.actor)}
          </strong>
          <small>
            Owner {staff(e.owner)} · due {e.due} {e.plan?.title}
          </small>
          {e.note && <p>Staff only · {e.note}</p>}
          {e.instructions && <p>Released · {e.instructions}</p>}
          {e.completed && <p>Student reported completion · {e.completed}</p>}
          <Reasons reasons={e.evidence} />
        </article>
      ))}
    </>
  );
}
