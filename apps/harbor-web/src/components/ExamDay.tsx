import { useState, useEffect, useCallback, useRef } from "preact/hooks";
import {
  dayReport,
  dayTotals,
  dayTasks,
  dayUpdates,
  type DayView,
  type DayRoom,
  type DayPerson,
  type DayIncident,
  type DaySeat,
} from "@harbor/attempt-protocol";
import { dayRequest, RuntimeSessionError } from "@/lib/runtime-session";
import { downloadBlobFile } from "@/lib/harbor-runtime/downloads";
import "./exam-day.css";
type Input = Record<string, unknown>;
type Run = (input: Input) => void;
type Preview = { recipients: DayPerson[]; token: string; message: string };
function download(name: string, data: unknown) {
  downloadBlobFile({
    filename: "exam-day-" + name + ".json",
    blob: new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  });
}
function time(t: string | null, zone?: string) {
  return t
    ? new Date(t).toLocaleTimeString([], { timeZone: zone, hour: "2-digit", minute: "2-digit" })
    : "—";
}
function address(r: DayRoom) {
  return JSON.stringify([r.exam, r.room]);
}
function age(t: string, now: string) {
  return Math.max(0, Math.floor((Date.parse(now) - Date.parse(t)) / 60000)) + " min";
}
function People({
  people,
  label,
  name,
  value,
  optional = false,
}: {
  people: DayPerson[];
  label: string;
  name: string;
  value?: string | null;
  optional?: boolean;
}) {
  return (
    <label class="field">
      {label}
      <select name={name} required={!optional} value={value ?? ""}>
        <option value="">Choose staff</option>
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} · {p.id.slice(-6)}
          </option>
        ))}
      </select>
    </label>
  );
}
function Duty({
  room,
  owner,
  task,
}: {
  room: DayRoom;
  owner?: string | null;
  task?: string | null;
}) {
  return (
    <>
      <People people={room.operators} name="owner" label="Owner" value={owner} />
      <label class="field">
        Next action
        <select name="task" required value={task ?? ""}>
          <option value="">Choose action</option>
          {dayTasks.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </label>
    </>
  );
}
const person = (room: DayRoom, id: string | null) =>
  room.operators.find((p) => p.id === id)?.name ?? id ?? "Unassigned";
const payload = (form: HTMLFormElement) => Object.fromEntries(new FormData(form));
function Incident({
  room,
  i,
  run,
  preview,
}: {
  room: DayRoom;
  i: DayIncident;
  run: Run;
  preview?: Preview;
}) {
  const send = (kind: string, extra: Input = {}) => run({ incident: i.id, kind, ...extra });
  const cases = room.seats.flatMap((s) =>
    i.learner && s.learner !== i.learner ? [] : s.cases.filter((c) => !c.incident),
  );
  return (
    <details>
      <summary>
        {i.category} · {i.resolved ? "Resolved" : person(room, i.owner)} ·{" "}
        {time(i.opened, room.zone)}
      </summary>
      {i.tickets.length > 0 && <p>Linked cases · {i.tickets.join(", ")}</p>}
      {i.notices.map((n) => (
        <p key={n.id}>
          {n.message} · {person(room, n.recipient)} ·{" "}
          {n.failed
            ? "Delivery failed · call the staffed desk"
            : n.acknowledged
              ? "Acknowledged " + time(n.acknowledged, room.zone)
              : "Awaiting acknowledgement"}
        </p>
      ))}
      {!i.resolved && (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send("Take", payload(e.currentTarget));
            }}
          >
            <fieldset class="day-fields">
              <Duty room={room} owner={i.owner} task={i.task} />
              <button type="submit" class="secondary-action">
                {i.acknowledged ? "Update owner and action" : "Acknowledge escalation"}
              </button>
            </fieldset>
          </form>
          {cases.length > 0 && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                send("Link", payload(e.currentTarget));
              }}
            >
              <fieldset class="day-fields">
                <label class="field">
                  Open case
                  <select name="ticket" required>
                    {cases.map((t) => (
                      <option key={t.id}>{t.id}</option>
                    ))}
                  </select>
                </label>
                <button type="submit" class="secondary-action">
                  Link case
                </button>
              </fieldset>
            </form>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send("Preview", payload(e.currentTarget));
            }}
          >
            <fieldset class="day-fields">
              <label class="field">
                Staff update
                <select name="message">
                  {dayUpdates.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
              <button type="submit" class="secondary-action">
                Preview recipients
              </button>
            </fieldset>
          </form>
          {preview && (
            <section class="campus-preview">
              <h4>
                {room.title} · {room.room}
              </h4>
              <p>{preview.message}</p>
              {preview.recipients.map((p) => (
                <p key={p.id}>
                  {p.name || "Unavailable · call the staffed desk"} · {p.id.slice(-6)}
                </p>
              ))}
              {preview.recipients.some((p) => p.name) ? (
                <button
                  class="primary-action"
                  type="button"
                  onClick={() => send("Notify", { message: preview.message, token: preview.token })}
                >
                  Send to supervision
                </button>
              ) : (
                <p>No active supervisors. Call the staffed desk.</p>
              )}
            </section>
          )}
          {i.acknowledged && (
            <button class="secondary-action" type="button" onClick={() => send("Resolve")}>
              Resolve incident only
            </button>
          )}
        </>
      )}
    </details>
  );
}
function Seat({ s, room, run, admin }: { s: DaySeat; room: DayRoom; run: Run; admin: boolean }) {
  const send = (kind: string, details: Input = {}) => run({ learner: s.learner, kind, ...details });
  return (
    <details class="day-seat">
      <summary>
        <span>
          {s.name} · {s.learner.slice(-6)}
        </span>
        <span>
          {s.state}
          {s.mark && s.mark !== s.state ? " · " + s.mark : ""}
        </span>
        <span>
          {s.contact} {s.seen && time(s.seen, room.zone)}
        </span>
        <span>{s.flags.join(" · ") || "—"}</span>
      </summary>
      {s.started && (
        <p>
          Started {time(s.started, room.zone)}
          {s.transferred && " · Workstation transferred"}
        </p>
      )}
      {s.receipt && (
        <p>
          Receipt {s.receipt} · {s.graded ? "Graded" : "Grading pending"} ·{" "}
          {s.returned ? "Grade return acknowledged" : "No return confirmed"}
        </p>
      )}
      {s.makeup && <p>Makeup · {s.makeup}</p>}
      {s.cases.map((t) => (
        <p key={t.id}>
          {t.desk ? (
            <a href={"/support" + location.search + "&case=" + encodeURIComponent(t.id)}>
              Case {t.id}
            </a>
          ) : (
            "Case " + t.id
          )}{" "}
          · Waiting since {time(t.waiting, room.zone)}
        </p>
      ))}
      {s.owner && (
        <p>
          {person(room, s.owner)} · {s.task}
          {s.holder && " · Device with " + person(room, s.holder)}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send("Assign", payload(e.currentTarget));
        }}
      >
        <fieldset class="day-fields">
          <Duty room={room} owner={s.owner} task={s.task} />
          {s.finish && (
            <People
              people={room.operators}
              name="holder"
              label="Device custodian"
              value={s.holder}
            />
          )}
          <button type="submit" class="secondary-action">
            Save responsibility
          </button>
        </fieldset>
      </form>
      {s.state === "Started" && (
        <div class="card-actions">
          {["Lost", "Break", "Check contact"].map((k, i) => (
            <button class="secondary-action" key={k} type="button" onClick={() => send(k)}>
              {["Confirm contact loss", "Scheduled break", "Resume contact checks"][i]}
            </button>
          ))}
        </div>
      )}
      {admin && (
        <details>
          <summary>Record an authorized decision</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const { decision, reference } = payload(e.currentTarget);
              if (typeof decision === "string") send(decision, { reference });
            }}
          >
            <fieldset class="day-fields">
              <label class="field">
                Closeout record only
                <select name="decision">
                  <option>{s.started ? "Voided" : "Deferred"}</option>
                  <option>Restore</option>
                </select>
              </label>
              <label class="field">
                Authorization record ID
                <input name="reference" required minLength={3} maxLength={64} />
              </label>
              <button type="submit" class="secondary-action">
                Record decision
              </button>
            </fieldset>
          </form>
        </details>
      )}
    </details>
  );
}
const filters: Record<string, (s: DaySeat) => boolean> = {
  "All seats": () => true,
  "Needs attention": (s) => !!s.flags.length,
  "Start due": (s) => s.flags.includes("Start due"),
  Contact: (s) => ["Lost", "Stale"].includes(s.contact),
  Cases: (s) => !!s.cases.length,
  "Pending finishes": (s) => s.finish,
  Unresolved: (s) => s.state === "Expected" || s.state === "Started",
  Outstanding: (s) => s.needs,
  Accepted: (s) => s.state === "Accepted",
  Absent: (s) => s.state === "Absent",
  Deferred: (s) => s.state === "Deferred",
  Voided: (s) => s.state === "Voided",
};
export function ExamDay() {
  const params = new URLSearchParams(location.search);
  const [day, setDay] = useState(params.get("examDay") ?? "");
  const [room, pick] = useState(params.get("room") ?? "");
  const [selected, select] = useState(params.get("sitting") ?? "");
  const [filter, filterBy] = useState(params.get("filter") ?? "All seats");
  const [period, limit] = useState(params.get("period") ?? "Live and upcoming");
  const [data, set] = useState<DayView>();
  const [preview, show] = useState<{ id: unknown; value: Preview }>();
  const [error, fail] = useState(""),
    [notice, say] = useState("");
  const [busy, wait] = useState(false),
    [offline, disconnect] = useState(false),
    [now, tick] = useState(Date.now);
  const heading = useRef<HTMLHeadingElement>(null);
  const refresh = useCallback(async () => {
    try {
      const view = await dayRequest<DayView>({ day, kind: "View" });
      set(view);
      disconnect(false);
      fail("");
      tick(Date.now());
    } catch (e) {
      if (e instanceof RuntimeSessionError && [401, 403].includes(e.status ?? 0)) set(undefined);
      disconnect(true);
      fail(String(e));
    }
  }, [day]);
  useEffect(() => {
    refresh().catch((e) => fail(String(e)));
    const down = () => disconnect(true),
      up = () => {
        refresh().catch((e) => fail(String(e)));
      };
    const interval = setInterval(up, 15000),
      clock = setInterval(() => tick(Date.now()), 5000);
    window.addEventListener("offline", down);
    window.addEventListener("online", up);
    return () => {
      clearInterval(interval);
      clearInterval(clock);
      window.removeEventListener("offline", down);
      window.removeEventListener("online", up);
    };
  }, [refresh]);
  useEffect(() => {
    if (!data) return;
    const query = new URLSearchParams({
      examDay: data.day,
      room,
      sitting: selected,
      filter,
      period,
    });
    if (location.pathname === "/institution")
      history.replaceState(null, "", "/institution?" + query.toString());
  }, [data, room, selected, filter, period]);
  useEffect(() => {
    if (selected) heading.current?.focus();
  }, [selected]);
  const stale = offline || !data || now - Date.parse(data.refreshed) > 35000;
  const current = data?.rooms.find((r) => address(r) === selected);
  const uncovered = current?.seats.filter((s) => s.needs && !s.owner && !s.finish).length ?? 0;
  async function perform(input: Input) {
    if (!data || stale) return;
    wait(true);
    fail("");
    say("");
    show(undefined);
    try {
      const result = await dayRequest<Preview>({
        day: data.day,
        exam: current?.exam,
        room: current?.room,
        ...input,
      });
      if (input.kind === "Preview") show({ id: input.incident, value: result });
      else if (input.kind === "Report") download(data.day + "-" + input.edition, result);
      else {
        say(input.kind === "Notify" ? "Update recorded. Check delivery below." : "Saved");
        await refresh();
      }
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  const run: Run = (input) => void perform(input);
  const matches = filters[filter] ?? filters["All seats"]!;
  const all = data?.rooms ?? [];
  const visible = all.filter(
    (r) =>
      (!room || r.room === room) &&
      (period === "Whole day" ||
        !r.close ||
        r.close >= (data?.refreshed ?? "") ||
        r.seats.some((s) => s.needs) ||
        r.incidents.some((i) => !i.resolved)),
  );
  const scope = visible.flatMap((r) => r.seats),
    totals = dayTotals(scope);
  const counts: [string, number][] = [
    ["All seats", totals.expected],
    ["Start due", totals.waiting],
    ["Contact", totals.interrupted],
    ["Cases", totals.cases],
    ["Pending finishes", totals.finishes],
    ["Needs attention", totals.attention],
  ];
  const group = (r: DayRoom) => JSON.stringify([r.school, r.room]);
  const priority = new Map<string, number>();
  for (const r of visible)
    priority.set(
      group(r),
      (priority.get(group(r)) ?? 0) +
        r.seats.filter((s) => s.flags.length).length +
        r.incidents.filter((i) => !i.resolved).length,
    );
  const rows = visible
    .map((r) => ({ r, t: dayTotals(r.seats), open: r.incidents.filter((i) => !i.resolved).length }))
    .filter(({ r }) => r.seats.some(matches))
    .sort(
      (a, b) =>
        (priority.get(group(b.r)) ?? 0) - (priority.get(group(a.r)) ?? 0) ||
        a.r.school.localeCompare(b.r.school) ||
        a.r.room.localeCompare(b.r.room) ||
        a.r.opens.localeCompare(b.r.opens),
    );
  function change(id = "") {
    select(id);
    show(undefined);
    say("");
    fail("");
  }
  return (
    <section class="exam-day">
      <div class="campus-title">
        <h2>Exam day</h2>
        <div class="card-actions">
          {data && (
            <button
              class="secondary-action"
              type="button"
              onClick={() => download(data.day + "-handoff", dayReport(data, true))}
            >
              Download handoff
            </button>
          )}
          <button
            class="secondary-action"
            type="button"
            onClick={() => {
              fail("");
              refresh().catch((e) => fail(String(e)));
            }}
          >
            Refresh
          </button>
        </div>
      </div>
      <p role="status">
        {stale
          ? data
            ? "Stale counts · actions paused"
            : offline
              ? "Unavailable"
              : "Loading…"
          : "Updated"}{" "}
        {data && new Date(data.refreshed).toLocaleString()} {notice}
      </p>
      {error && <p role="alert">{error}</p>}
      <div class="day-fields">
        <label class="field">
          Sitting date
          <input
            type="date"
            value={data?.day ?? day}
            onChange={(e) => {
              change();
              pick("");
              set(undefined);
              setDay(e.currentTarget.value);
            }}
          />
        </label>
        <label class="field">
          Room
          <select
            value={room}
            onChange={(e) => {
              pick(e.currentTarget.value);
              change();
            }}
          >
            <option value="">All rooms</option>
            {[...new Set(all.map((r) => r.room))].sort().map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label class="field">
          Schedule
          <select
            value={period}
            onChange={(e) => {
              limit(e.currentTarget.value);
              change();
            }}
          >
            <option>Live and upcoming</option>
            <option>Whole day</option>
          </select>
        </label>
        <label class="field">
          Roster
          <select value={filter} onChange={(e) => filterBy(e.currentTarget.value)}>
            {Object.keys(filters).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
      </div>
      {data && (
        <>
          <div class="day-totals">
            {counts.map(([label, n]) => (
              <button
                key={label}
                type="button"
                aria-pressed={label === filter}
                onClick={() => {
                  change();
                  filterBy(label);
                }}
              >
                <strong>{n}</strong>
                {label}
              </button>
            ))}
          </div>
          <p>
            {totals.people} people · {totals.started} started ·{" "}
            {visible.reduce((n, r) => n + r.incidents.filter((i) => !i.resolved).length, 0)} open
            incidents
          </p>
          {current ? (
            <section key={selected}>
              <button class="secondary-action" type="button" onClick={() => change()}>
                All sittings
              </button>
              <h3 ref={heading} tabIndex={-1}>
                {current.title} · {current.room}
              </h3>
              {current.original && <p>Makeup for {current.original}</p>}
              <fieldset disabled={busy || stale}>
                <details>
                  <summary>Open room incident</summary>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      run({ kind: "Open", ...payload(e.currentTarget) });
                    }}
                  >
                    <fieldset class="day-fields">
                      <label class="field">
                        Category
                        <select name="category">
                          {["Sign-in", "Connection", "Device", "Room disruption", "Submission"].map(
                            (k) => (
                              <option key={k}>{k}</option>
                            ),
                          )}
                        </select>
                      </label>
                      <Duty room={current} />
                      <button type="submit" class="primary-action">
                        Open and acknowledge
                      </button>
                    </fieldset>
                  </form>
                </details>
                {uncovered > 0 && (
                  <details>
                    <summary>Assign unowned seats · {uncovered}</summary>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        run({ kind: "Cover", ...payload(e.currentTarget) });
                      }}
                    >
                      <fieldset class="day-fields">
                        <Duty room={current} />
                        <button type="submit" class="secondary-action">
                          Assign {uncovered} in this sitting
                        </button>
                      </fieldset>
                    </form>
                  </details>
                )}
                {current.incidents.map((i) => (
                  <Incident
                    key={i.id}
                    room={current}
                    i={i}
                    run={run}
                    preview={preview?.id === i.id ? preview.value : undefined}
                  />
                ))}
                <h3>
                  {filter} · {current.seats.filter(matches).length}
                </h3>
                {current.seats.filter(matches).map((s) => (
                  <Seat key={s.learner} room={current} s={s} run={run} admin={data.admin} />
                ))}
              </fieldset>
            </section>
          ) : (
            <>
              {rows.length === 0 && <p>No matching sittings.</p>}
              {rows.map(({ r, t, open }) => (
                <button
                  type="button"
                  class="day-row"
                  key={address(r)}
                  onClick={() => change(address(r))}
                >
                  <span>
                    <strong>
                      {r.school} · {r.room}
                    </strong>
                    {r.title}
                  </span>
                  <span>
                    {time(r.opens, r.zone)}
                    <small>{r.zone}</small>
                  </span>
                  <span>
                    {t.started} / {t.expected} started
                    <small>
                      {t.waiting} due · {t.interrupted} stale or lost
                    </small>
                  </span>
                  <span>
                    {open} incidents · {t.cases} cases
                    <small>
                      {t.oldest ? "Oldest " + age(t.oldest, data.refreshed) : "No waiting cases"}
                    </small>
                  </span>
                  <span>
                    {t.finishes} pending finishes<small>{t.attention} seats flagged</small>
                  </span>
                </button>
              ))}
            </>
          )}
          {all.length > 0 && (
            <details>
              <summary>Shift and closeout · Whole day</summary>
              <p>
                {all.length} sittings · {dayTotals(all.flatMap((r) => r.seats)).expected} seats
              </p>
              <div class="card-actions">
                {(["Accepted", "Absent", "Deferred", "Voided", "Unresolved"] as const).map((k) => (
                  <button
                    type="button"
                    key={k}
                    class="secondary-action"
                    onClick={() => {
                      change();
                      pick("");
                      limit("Whole day");
                      filterBy(k);
                    }}
                  >
                    {k} · {all.flatMap((r) => r.seats).filter(filters[k]!).length}
                  </button>
                ))}
              </div>
              <div class="card-actions">
                {["Handoff", "Closeout"].map((kind) => (
                  <button
                    type="button"
                    class="secondary-action"
                    key={kind}
                    disabled={busy || stale}
                    onClick={() => run({ kind })}
                  >
                    Record {kind.toLowerCase()}
                  </button>
                ))}
              </div>
              {data.editions.map((e) => (
                <div class="campus-title" key={e.id}>
                  <button
                    class="secondary-action"
                    disabled={busy || stale}
                    type="button"
                    onClick={() => run({ kind: "Report", edition: e.id })}
                  >
                    Download {e.kind} #{e.id} · {new Date(e.at).toLocaleString()}
                  </button>
                  {e.accepted ? (
                    <span>
                      Accepted by {e.by} · {time(e.accepted)}
                    </span>
                  ) : (
                    e.kind === "Handoff" &&
                    e.actor !== data.actor && (
                      <button
                        class="secondary-action"
                        type="button"
                        disabled={busy || stale}
                        onClick={() => run({ kind: "Accept", edition: e.id })}
                      >
                        Accept handoff
                      </button>
                    )
                  )}
                </div>
              ))}
            </details>
          )}
        </>
      )}
    </section>
  );
}
