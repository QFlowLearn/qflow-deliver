import { useRef, useState } from "preact/hooks";
import {
  collectionActions,
  deviceStatus,
  preparedFor,
  reconcile,
  type ContinuationReport,
} from "@harbor/attempt-protocol";
import { continuationReport } from "@/lib/runtime-session";
import "./continuation.css";

function when(value: string) {
  return new Date(value).toLocaleString();
}
export function Continuation({ id }: { id: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [report, set] = useState<ContinuationReport>();
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  const [mode, choose] = useState("connected");
  const [filter, show] = useState("all");
  const [asOf, clock] = useState(0);
  const [learner, select] = useState("");
  async function run(body?: Record<string, unknown>) {
    wait(true);
    fail("");
    try {
      const view = await continuationReport(id, body);
      set(view);
      choose(view.policy ? "continue" : "connected");
      clock(Date.now());
      select("");
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  function load(body?: Record<string, unknown>) {
    run(body).catch((e) => fail(String(e)));
  }
  const revision = report?.issues.length ? undefined : report?.policy?.revision;
  const totals = reconcile(report?.rows ?? []);
  return (
    <>
      <button
        type="button"
        class="secondary-action"
        onClick={() => {
          dialog.current?.showModal();
          load();
        }}
      >
        Offline delivery
      </button>
      <dialog ref={dialog} class="exam-plan continuation" aria-label="Offline delivery">
        <header>
          <h2>Offline delivery</h2>
          <div class="card-actions">
            <button type="button" disabled={busy} class="secondary-action" onClick={() => load()}>
              Refresh
            </button>
            <button type="button" class="secondary-action" onClick={() => dialog.current?.close()}>
              Close
            </button>
          </div>
        </header>
        {error && <p role="alert">{error}</p>}
        {busy && <p role="status">Checking published form…</p>}
        {report && (
          <fieldset disabled={busy} key={asOf}>
            <details open={!report.policy || !!report.issues.length}>
              <summary>
                {report.policy
                  ? "Connected start · up to " + report.policy.minutes + " minutes offline"
                  : "Connected delivery"}
              </summary>
              <p>Version {report.version}</p>
              {report.policy && (
                <p>
                  Authorized by {report.policy.actor} · {when(report.policy.at)}
                </p>
              )}
              <p>{report.inventory.join(" · ")}</p>
              {report.issues.map((issue, i) => (
                <p key={i} role="alert">
                  {issue}
                </p>
              ))}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const body = Object.fromEntries(new FormData(e.currentTarget));
                  load({
                    ...body,
                    action: "policy",
                    minutes: mode === "connected" ? 0 : body.minutes,
                  });
                }}
              >
                <div class="cont-fields">
                  <label>
                    Delivery
                    <select value={mode} onChange={(e) => choose(e.currentTarget.value)}>
                      <option value="connected">Connected</option>
                      <option value="continue">Offline continuation</option>
                      <option disabled>Offline start · unqualified</option>
                    </select>
                  </label>
                  {mode === "continue" && (
                    <label>
                      Maximum minutes offline
                      <input
                        name="minutes"
                        type="number"
                        min={1}
                        max={240}
                        required
                        defaultValue={report.policy?.minutes ?? 40}
                      />
                    </label>
                  )}
                </div>
                {mode === "continue" && (
                  <p>
                    Rehearsal only · Managed Chromium in staffed rooms. Start online and reconnect
                    before each student’s deadline. Late answers require review.
                  </p>
                )}
                <label>
                  {mode === "continue" ? "Supervised recovery instructions" : "Reason for change"}
                  <input
                    name="reason"
                    defaultValue={report.policy?.recovery ?? ""}
                    maxLength={400}
                    required
                  />
                </label>
                <button
                  class="primary-action"
                  type="submit"
                  disabled={
                    (mode === "continue" && !!report.issues.length) ||
                    (mode === "connected" && !report.policy) ||
                    report.rows.some((r) => r.attempt)
                  }
                >
                  Save delivery policy
                </button>
              </form>
            </details>
            {report.policy && (
              <>
                <h3>
                  {totals.confirmed} confirmed · {totals.outstanding.length} outstanding ·{" "}
                  {totals.graded} results
                </h3>
                <div class="cont-fields">
                  <label>
                    Collection list
                    <select value={filter} onChange={(e) => show(e.currentTarget.value)}>
                      <option value="all">All students</option>
                      <option value="open">Outstanding</option>
                      <option value="devices">Unprepared devices</option>
                    </select>
                  </label>
                  <span>As of {when(new Date(asOf).toISOString())}</span>
                </div>
                <table>
                  <thead>
                    <tr>
                      <th>Student</th>
                      <th>Device</th>
                      <th>Last contact</th>
                      <th>Submission</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.rows
                      .filter(
                        (r) =>
                          filter === "all" ||
                          (filter === "open"
                            ? totals.outstanding.includes(r)
                            : !r.receipt && !preparedFor(r, revision, asOf)),
                      )
                      .map((r) => (
                        <tr key={r.learner}>
                          <th>
                            <button
                              type="button"
                              class="text-action"
                              onClick={() => select(r.learner)}
                            >
                              {r.name}
                            </button>
                            <small>
                              {r.room}
                              {r.duration ? " · " + r.duration / 60 + " min" : ""}
                            </small>
                          </th>
                          <td>
                            {r.rehearsal ? "Rehearsal · " : ""}
                            {r.device ?? "Unverified"}
                            {r.expires && <small>Until {when(r.expires)}</small>}
                          </td>
                          <td>
                            {r.seen
                              ? Math.max(0, Math.floor((asOf - Date.parse(r.seen)) / 60000)) +
                                " min ago"
                              : "Unknown"}
                          </td>
                          <td>
                            {deviceStatus(r, revision, asOf)}
                            {r.receipt && (
                              <small>
                                {r.receipt} · {r.confirmed && when(r.confirmed)}
                              </small>
                            )}
                            {r.note && <small>{r.note}</small>}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    load(Object.fromEntries(new FormData(e.currentTarget)));
                  }}
                >
                  <div class="cont-fields">
                    <label>
                      Student
                      <select
                        name="learner"
                        value={learner}
                        onChange={(e) => select(e.currentTarget.value)}
                        required
                      >
                        <option value="">Choose…</option>
                        {report.rows.map((r) => (
                          <option key={r.learner} value={r.learner}>
                            {r.name} · {r.room}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Collection status
                      <select name="action">
                        {collectionActions.map((a) => (
                          <option key={a}>{a}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label>
                    Local reference or exception
                    <input name="reason" maxLength={400} required />
                  </label>
                  <button type="submit" class="secondary-action">
                    Record status
                  </button>
                </form>
                {totals.outstanding.length > 0 && (
                  <details>
                    <summary>Close with outstanding devices</summary>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        load({
                          action: "decision",
                          ...Object.fromEntries(new FormData(e.currentTarget)),
                        });
                      }}
                    >
                      <p>
                        Collect each device and preserve its work. This records a decision for the
                        current list. It does not submit, grade or mark students absent.
                      </p>
                      <label>
                        Recovery plan
                        <input required name="reason" maxLength={400} />
                      </label>
                      <button class="secondary-action" type="submit">
                        Authorize closure with exceptions
                      </button>
                    </form>
                  </details>
                )}
              </>
            )}
            {!!report.history.length && (
              <details>
                <summary>Decision history</summary>
                {report.history.map((h, i) => (
                  <p key={i}>
                    {when(h.at)} · {h.actor} · {h.action.split(" exceptions ")[0]} ·{" "}
                    {report.rows.find((r) => r.learner === h.learner)?.name} {h.reason}
                  </p>
                ))}
              </details>
            )}
          </fieldset>
        )}
      </dialog>
    </>
  );
}
