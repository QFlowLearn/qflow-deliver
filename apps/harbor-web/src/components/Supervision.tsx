import { openProvider } from "./ProctorCheck";
import { useCallback, useRef, useState, useEffect } from "preact/hooks";
import {
  totals,
  type Watch,
  type WatchRow,
  type Preview,
  type Intervention,
  type AuditEntry,
} from "@harbor/attempt-protocol";
import { supervision } from "@/lib/runtime-session";
import { time, IncidentPanel, ActionPanel } from "./SupervisionPanels";
import { administrationRecord } from "./AdministrationRecord";
import "./supervision.css";

function remaining(row: WatchRow, now: number) {
  if (row.attendance !== "Active") return "—";
  const t = row.live;
  if (!t?.deadline) return "Untimed";
  const seconds = Math.max(
    0,
    Math.ceil((Date.parse(t.deadline) - (t.paused ? Date.parse(t.paused) : now)) / 1000),
  );
  return (
    (t.paused ? "Paused · " : "") +
    Math.floor(seconds / 60) +
    ":" +
    String(seconds % 60).padStart(2, "0")
  );
}
function Count({ rows, name }: { rows: WatchRow[]; name: string }) {
  const t = totals(rows);
  return (
    <tr>
      <th scope="row">{name}</th>
      <td>{t.active}</td>
      <td>{t.submitted}</td>
      <td>{t.waiting}</td>
      <td>{t.unknown}</td>
      <td>{t.attention}</td>
    </tr>
  );
}
export function Supervision({
  id,
  title,
  provider,
}: {
  id: string;
  title: string;
  provider?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Watch>();
  const [offline, setOffline] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [room, setRoom] = useState("");
  const [learner, setLearner] = useState(provider ?? "");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const [panel, setPanel] = useState("Attendance");
  const [action, setAction] = useState("Extend");
  const [preview, setPreview] = useState<Preview>();
  const [audit, setAudit] = useState<AuditEntry[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const refresh = useCallback(async () => {
    try {
      setData(await supervision(id));
      setOffline(false);
      setNow(Date.now());
    } catch {
      setOffline(true);
    }
  }, [id]);
  useEffect(() => {
    if (!open) return;
    const update = () => void refresh(),
      disconnect = () => setOffline(true);
    update();
    const poll = setInterval(update, 10000),
      tick = setInterval(() => setNow(Date.now()), 1000);
    window.addEventListener("offline", disconnect);
    window.addEventListener("online", update);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
      window.removeEventListener("offline", disconnect);
      window.removeEventListener("online", update);
    };
  }, [open, id, refresh]);
  const rows = data?.rows ?? [];
  const rooms = [...new Set(rows.map((r) => r.room))];
  const scoped = rows.filter((r) => !room || r.room === room);
  const selected = scoped.find((r) => r.id === learner);
  const stale = offline || !data || now - Date.parse(data.refreshed) > 25000;
  const visible = scoped.filter(
    (r) =>
      (!search || (r.name + " " + r.id).toLowerCase().includes(search.toLowerCase())) &&
      (!filter ||
        (filter === "Attention"
          ? r.flags.length
          : filter === "Pending"
            ? r.submitting
            : r.attendance === filter)),
  );
  const scopeName = selected?.name || room || "All sittings";
  const names = new Map(rows.map((r) => [r.id, r.name]));
  function select(id: string) {
    setLearner(id);
    setPreview(undefined);
    setAudit(undefined);
    setNotice("");
    setError("");
  }
  async function command(kind: string, body: Record<string, unknown> = {}) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const input = { kind, room, learner, ...body };
      if (kind === "refer") {
        await supervision(id, input);
        setNotice("Incident referred for integrity review.");
        return;
      }
      if (kind === "evidence") {
        openProvider(await supervision<{ url: string; token: string }>(id, input), true);
        return;
      }
      if (kind === "preview") {
        setPreview(await supervision<Preview>(id, input));
        return;
      }
      if (kind === "timeline") {
        setAudit(await supervision<AuditEntry[]>(id, input));
        return;
      }
      if (kind === "apply") {
        const results = await supervision<Intervention[]>(id, input);
        const applied = results.filter((r) => r.outcome === "Applied").length;
        const excluded = results.filter((r) => r.outcome.startsWith("Excluded")).length;
        setNotice(
          applied +
            " applied · " +
            excluded +
            " excluded · " +
            (results.length - applied - excluded) +
            " not confirmed" +
            (results.length === 1 && applied === 1 && results[0].deadline
              ? " · Deadline " + time(results[0].deadline)
              : ""),
        );
        setPreview(undefined);
        setPanel("Interventions");
      } else {
        await supervision(id, input);
        setNotice("Recorded");
      }
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to confirm change. Refresh to check.");
      setPreview(undefined);
    } finally {
      setBusy(false);
    }
  }
  const disabled = busy || stale;
  const cases =
    data?.incidents.filter((i) =>
      i.learner_id
        ? scoped.some((r) => r.id === i.learner_id) && (!learner || learner === i.learner_id)
        : !(selected?.room || room) || i.room === (selected?.room || room),
    ) ?? [];
  return (
    <>
      <button
        class="secondary-action"
        type="button"
        onClick={() => {
          dialog.current?.showModal();
          setOpen(true);
        }}
      >
        {provider ? "Open provider review" : "Supervise exam"}
      </button>
      <dialog
        ref={dialog}
        aria-label="Exam supervision"
        class="readiness report supervision"
        onClose={() => {
          setOpen(false);
          setPreview(undefined);
          setData(undefined);
        }}
      >
        <header class="check-actions">
          <h2>{title}</h2>
          <span role="status">
            {stale ? (data || offline ? "Stale data" : "Loading…") : "Live"} · Last refresh{" "}
            {time(data?.refreshed)}
          </span>
          <button type="button" onClick={() => void refresh()}>
            Refresh
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              if (data && !administrationRecord(data, title))
                setError("Allow pop-ups to open the administration record.");
            }}
          >
            Administration record
          </button>
          <button type="button" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </header>
        {data?.notices?.map((n) => (
          <p key={n.id} role="status">
            {n.room} · {time(n.sent)} · {n.message}{" "}
            <button
              type="button"
              disabled={busy || stale}
              onClick={() => void command("notice", { id: n.id })}
            >
              Acknowledge update
            </button>
          </p>
        ))}
        {error && <p role="alert">{error}</p>}
        <div role="status">{notice}</div>
        {data && (
          <>
            <table class="watch-count">
              <thead>
                <tr>
                  <th>Sitting</th>
                  <th>Active</th>
                  <th>Submitted</th>
                  <th>Not started</th>
                  <th>Unconfirmed</th>
                  <th>Needs attention</th>
                </tr>
              </thead>
              <tbody>
                {rooms.map((name) => (
                  <Count key={name} name={name} rows={rows.filter((r) => r.room === name)} />
                ))}
              </tbody>
              <tfoot>
                <Count name={"Total · " + rows.length} rows={rows} />
              </tfoot>
            </table>
            <div class="check-actions">
              <label>
                Sitting
                <select
                  value={room}
                  onChange={(e) => {
                    setRoom(e.currentTarget.value);
                    select("");
                  }}
                >
                  <option value="">All sittings</option>
                  {rooms.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </label>
              <label>
                Student
                <select value={learner} onChange={(e) => select(e.currentTarget.value)}>
                  <option value="">All in scope</option>
                  {scoped.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} · {r.id}
                    </option>
                  ))}
                </select>
              </label>
              {["Attendance", "Incidents", "Take action", "Interventions"].map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={name === panel}
                  onClick={() => {
                    setPanel(name);
                    setNotice("");
                    setError("");
                  }}
                >
                  {name}
                  {name === "Incidents" ? " (" + cases.filter((i) => !i.resolved).length + ")" : ""}
                </button>
              ))}
            </div>
            {panel === "Attendance" && (
              <>
                <div class="check-actions">
                  <label>
                    Find student{" "}
                    <input
                      type="search"
                      value={search}
                      onInput={(e) => setSearch(e.currentTarget.value)}
                    />
                  </label>
                  <label>
                    Show
                    <select value={filter} onChange={(e) => setFilter(e.currentTarget.value)}>
                      <option value="">Everyone</option>
                      {[
                        "Attention",
                        "Active",
                        "Submitted",
                        "Not started",
                        "Pending",
                        "Unconfirmed",
                      ].map((f) => (
                        <option key={f}>{f}</option>
                      ))}
                    </select>
                  </label>
                  {selected && (
                    <>
                      <strong>{selected.name}</strong>
                      {selected.proctor && (
                        <>
                          <span>{selected.proctor.state}</span>
                          {selected.proctor.state === "Pending review" && (
                            <span>Wait for live identity verification before entry.</span>
                          )}
                          {selected.proctor.state === "Declined" && (
                            <span>Refer to the exam director for an approved alternative.</span>
                          )}
                          {selected.proctor.state === "Provider unavailable" && (
                            <button
                              disabled={disabled}
                              type="button"
                              onClick={() => setPanel("Incidents")}
                            >
                              Record provider outage
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={disabled || selected.proctor.state === "Finished"}
                            onClick={() => void command("refreshProctor")}
                          >
                            {selected.live?.receipt ? "Finish proctor session" : "Refresh check-in"}
                          </button>
                          {selected.proctor.incident && (
                            <>
                              <span>
                                Incident {selected.proctor.incident} ·{" "}
                                {selected.proctor.disposition ?? "Review required"}
                              </span>
                              {selected.proctor.reviewer && (
                                <>
                                  <button
                                    type="button"
                                    disabled={disabled}
                                    onClick={() =>
                                      void command("evidence", {
                                        incident: selected.proctor?.incident,
                                      })
                                    }
                                  >
                                    Open restricted evidence
                                  </button>
                                  {!selected.proctor.disposition && (
                                    <form
                                      key={selected.id}
                                      onSubmit={(e) => {
                                        e.preventDefault();
                                        return void command("disposition", {
                                          resolution: new FormData(e.currentTarget).get(
                                            "resolution",
                                          ),
                                          incident: selected.proctor?.incident,
                                        });
                                      }}
                                    >
                                      <label>
                                        Review outcome
                                        <select name="resolution" required>
                                          <option value="">Select</option>
                                          <option>Cleared</option>
                                          <option>Referred</option>
                                          <option>Inconclusive</option>
                                        </select>
                                      </label>
                                      <button type="submit" disabled={disabled}>
                                        Record disposition
                                      </button>
                                    </form>
                                  )}
                                </>
                              )}
                            </>
                          )}
                        </>
                      )}
                      {["Present", "Late", "Absent"].map((m) => (
                        <button
                          type="button"
                          key={m}
                          disabled={disabled || (m === "Absent" && !!selected.attempt)}
                          onClick={() => void command("attendance", { mark: m })}
                        >
                          Mark {m.toLowerCase()}
                        </button>
                      ))}
                      {selected.attempt && (
                        <>
                          <button type="button" onClick={() => void command("timeline")}>
                            Timeline and evidence
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPreview(undefined);
                              setAction("Transfer");
                              setPanel("Take action");
                            }}
                          >
                            Transfer workstation
                          </button>
                        </>
                      )}
                    </>
                  )}
                </div>
                {audit && (
                  <details>
                    <summary>Timeline and evidence · {scopeName}</summary>
                    <ol>
                      {audit.map((a, i) => (
                        <li key={i}>
                          {time(a.at)} · {a.kind}
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
                <div class="watch-list">
                  <table>
                    <thead>
                      <tr>
                        <th>Student</th>
                        <th>Attendance</th>
                        <th>Remaining</th>
                        <th>Save and contact</th>
                        <th>Attention</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visible.map((r) => (
                        <tr key={r.id} aria-selected={learner === r.id}>
                          <th scope="row">
                            <button type="button" onClick={() => select(r.id)}>
                              {r.name}
                            </button>
                            <div>{r.room}</div>
                          </th>
                          <td>
                            {r.attendance}
                            {r.proctor && (
                              <div>
                                {r.proctor.state}
                                {r.proctor.incident
                                  ? " · " + (r.proctor.disposition ?? "Review required")
                                  : ""}
                              </div>
                            )}
                            <br />
                            {r.mark}
                          </td>
                          <td>
                            <span aria-live="off">{remaining(r, now)}</span>
                            {r.live?.deadline && (
                              <small>
                                {" "}
                                · Deadline{" "}
                                <time dateTime={r.live.deadline}>{time(r.live.deadline)}</time>
                              </small>
                            )}
                          </td>
                          <td>
                            Saved {time(r.live?.saved)}
                            {r.attempt && (
                              <details>
                                <summary>Receipts</summary>Help reference · {r.attempt.slice(-8)}
                                <br />
                                Last save · {r.live?.lastSaveReceiptId ?? "Unconfirmed"}
                                <br />
                                Submission · {r.live?.receipt ?? "Unconfirmed"}
                                {r.live?.transferredAt && (
                                  <p>Transferred {time(r.live.transferredAt)}</p>
                                )}
                              </details>
                            )}
                            <div>Contact {time(r.seen)}</div>Local work ·
                            {r.pending === null
                              ? "Unknown"
                              : r.flags.includes("Contact overdue")
                                ? "Unknown · last reported " + r.pending + " pending"
                                : r.pending + " pending"}
                          </td>
                          <td>{r.flags.join(" · ")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {panel === "Incidents" && (
              <IncidentPanel {...{ selected, room, scopeName, disabled, command, cases, names }} />
            )}
            {panel === "Take action" && (
              <ActionPanel
                {...{
                  room,
                  learner,
                  scopeName,
                  action,
                  setAction,
                  preview,
                  setPreview,
                  command,
                  disabled,
                }}
                restricted={data.restricted}
              />
            )}
            {panel === "Interventions" && (
              <table>
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Time</th>
                    <th>Staff</th>
                    <th>Action</th>
                    <th>Reason</th>
                    <th>Deadline change</th>
                    <th>Outcome</th>
                  </tr>
                </thead>
                <tbody>
                  {data.history
                    .filter(
                      (h) =>
                        scoped.some((r) => r.id === h.learner_id) &&
                        (!learner || learner === h.learner_id),
                    )
                    .map((h) => (
                      <tr key={h.learner_id + h.at}>
                        <th>{names.get(h.learner_id)}</th>
                        <td>{time(h.at)}</td>
                        <td>{h.actor}</td>
                        <td>{h.action}</td>
                        <td>{h.reason}</td>
                        <td>
                          {time(h.previous)} → {time(h.deadline)}
                        </td>
                        <td>{h.outcome}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </dialog>
    </>
  );
}
