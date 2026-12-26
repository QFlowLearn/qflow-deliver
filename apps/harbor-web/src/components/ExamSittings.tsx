import { useRef, useState } from "preact/hooks";
import type { ExamSchedule, ScheduleWorkspace, Sitting } from "@harbor/attempt-protocol";
import { examSchedule } from "@/lib/runtime-session";
import { duration, SittingSummary } from "./SittingSummary";
import "./sittings.css";

const emptyRoom = (): Sitting => ({
  name: "",
  mode: "on-site",
  capacity: 30,
  instructions: "",
  opens: "",
  lastStart: "",
  close: "",
  learners: [],
  supervisors: [],
});
type Props = {
  id: string;
  title: string;
  originals: { assignmentId: string; title: string }[];
  form?: { assessmentTitle: string; versionNumber: number };
  refresh: () => Promise<unknown>;
};
export function ExamSittings({ id, title, originals, refresh, form }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState<ScheduleWorkspace>();
  const [message, say] = useState("");
  const [busy, wait] = useState(false);
  const [checked, review] = useState(false);
  const [query, search] = useState("");
  const [preview, select] = useState("");
  const [selected, choose] = useState(0);
  const [group, setGroup] = useState("");
  const [paste, setPaste] = useState("");
  const [unplaced, filter] = useState(false);
  async function run(action?: "preview" | "save" | "publish") {
    wait(true);
    say("");
    try {
      const data = await examSchedule(id, action && view ? { action, plan: view.plan } : undefined);
      setView(data);
      const valid = !data.issues.some((i) => !i.warning);
      review(action === "preview" && valid);
      if (action === "publish" && valid) {
        say("Schedule published");
        await refresh();
      } else if (action === "save") {
        say("Draft saved");
        await refresh();
      } else if (action) say(valid ? "Ready to publish" : "Resolve the blocking issues");
      if (action) dialog.current?.scrollTo(0, 0);
    } catch (e) {
      say(String(e));
    } finally {
      wait(false);
    }
  }
  function update(plan: ExamSchedule) {
    if (!view) return;
    setView({
      ...view,
      plan,
      issues: [],
      people: view.people.map((p) => ({ ...p, seat: undefined, adjustments: [] })),
    });
    review(false);
    say("Unsaved changes");
  }
  const plan = view?.plan;
  const room = plan?.rooms[selected];
  function patch(changes: Partial<Sitting>) {
    if (plan)
      update({
        ...plan,
        rooms: plan.rooms.map((r, i) => (i === selected ? { ...r, ...changes } : r)),
      });
  }
  function assign(ids: string[], index: number) {
    if (!plan) return;
    const moving = new Set(ids);
    update({
      ...plan,
      rooms: plan.rooms.map((r, i) => ({
        ...r,
        learners: [...r.learners.filter((id) => !moving.has(id)), ...(i === index ? ids : [])],
      })),
    });
  }
  const placed = new Set(plan?.rooms.flatMap((r) => r.learners));
  const names = new Map(view?.people.map((p) => [p.id, p.name]));
  const person = view?.people.find((p) => p.id === preview);
  const matches =
    view?.people.filter(
      (p) =>
        (!unplaced || !placed.has(p.id)) &&
        (!group || p.sections.includes(group)) &&
        (p.name + " " + p.id).toLowerCase().includes(query.toLowerCase()),
    ) ?? [];
  const blocks = view?.issues.filter((i) => !i.warning).length ?? 0;
  return (
    <>
      <button
        type="button"
        class="secondary-action"
        onClick={() => {
          dialog.current?.showModal();
          setView(undefined);
          choose(0);
          review(false);
          search("");
          setGroup("");
          select("");
          filter(false);
          setPaste("");
          run().catch((error: unknown) => say(String(error)));
        }}
      >
        Schedule sittings
      </button>
      <dialog ref={dialog} class="exam-plan" aria-label="Exam sittings">
        <header>
          <div>
            <h2>{title}</h2>
            <small>Exam sittings{view?.published ? " · Published" : ""}</small>
          </div>
          <button type="button" class="secondary-action" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </header>
        <div role="status">{busy ? "Loading…" : message}</div>
        {view && plan && (
          <fieldset disabled={busy}>
            <div class="plan-strip">
              <div>
                Form{" "}
                <strong>
                  {form ? form.assessmentTitle + " · v" + form.versionNumber : view.version}
                </strong>
                {form && (
                  <details>
                    <summary>Version ID</summary>
                    {view.version}
                  </details>
                )}
              </div>
              <div>
                Standard <strong>{view.standard}</strong>
              </div>
              <div>
                {duration(view.duration)} · {view.security}
              </div>
            </div>
            <div class="plan-controls">
              <label>
                Time zone
                <input
                  list="exam-zones"
                  value={plan.zone}
                  onInput={(e) => update({ ...plan, zone: e.currentTarget.value })}
                />
              </label>
              {view.published && (
                <label>
                  Reason for alternative
                  <input
                    maxLength={500}
                    value={plan.changeReason ?? ""}
                    onInput={(e) => update({ ...plan, changeReason: e.currentTarget.value })}
                  />
                </label>
              )}
              <datalist id="exam-zones">
                {["UTC", ...Intl.supportedValuesOf("timeZone")].map((z) => (
                  <option key={z} value={z} />
                ))}
              </datalist>
              <strong>
                {view.people.filter((p) => placed.has(p.id)).length} of {view.people.length} placed
              </strong>
              <button type="button" class="secondary-action" onClick={() => void run("save")}>
                Save draft
              </button>
              <button type="button" class="secondary-action" onClick={() => void run("preview")}>
                Check schedule
              </button>
              <button
                type="button"
                class="primary-action"
                disabled={!checked}
                onClick={() => void run("publish")}
              >
                {view.published ? "Publish changes" : "Publish schedule"}
              </button>
            </div>
            {!!view.issues.length && (
              <details class="plan-findings" open={blocks > 0}>
                <summary>
                  {blocks} blocking · {view.issues.length - blocks} warnings
                </summary>
                <div class="plan-issues">
                  {view.issues.map((i, k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => {
                        if (i.room !== undefined) {
                          choose(i.room);
                          setPaste("");
                        }
                        if (i.learner) {
                          filter(false);
                          setGroup("");
                          search(i.learner);
                          select(i.learner);
                        }
                        dialog.current
                          ?.querySelector<HTMLElement>(
                            i.learner && names.has(i.learner) ? ".plan-roster" : ".plan-rooms",
                          )
                          ?.focus();
                      }}
                    >
                      <strong>{i.warning ? "Warning" : "Blocked"}</strong>{" "}
                      {[
                        i.room !== undefined && plan.rooms[i.room]?.name,
                        i.learner && (names.get(i.learner) ?? i.learner),
                        i.message,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </button>
                  ))}
                </div>
              </details>
            )}
            <div class="plan-rooms" tabIndex={-1}>
              {plan.rooms.map((r, i) => (
                <button
                  type="button"
                  key={i}
                  aria-pressed={selected === i}
                  onClick={() => {
                    choose(i);
                    setPaste("");
                  }}
                >
                  {r.name || "Sitting " + (i + 1)} · {r.learners.length}/{r.capacity}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  choose(plan.rooms.length);
                  setPaste("");
                  update({
                    ...plan,
                    rooms: [
                      ...plan.rooms,
                      {
                        ...emptyRoom(),
                        opens: room?.opens ?? "",
                        lastStart: room?.lastStart ?? "",
                      },
                    ],
                  });
                }}
              >
                + Add sitting
              </button>
            </div>
            {room && (
              <>
                <div class="plan-fields">
                  <label>
                    Sitting name
                    <input
                      value={room.name}
                      onInput={(e) => patch({ name: e.currentTarget.value })}
                    />
                  </label>
                  <label>
                    Mode
                    <select
                      value={room.mode}
                      onChange={(e) =>
                        patch({
                          proctored: false,
                          mode: e.currentTarget.value === "remote" ? "remote" : "on-site",
                        })
                      }
                    >
                      <option value="on-site">On site</option>
                      <option value="remote">Remote</option>
                    </select>
                  </label>
                  {room.mode === "remote" && (
                    <label>
                      <input
                        type="checkbox"
                        checked={room.proctored ?? false}
                        onChange={(e) => patch({ proctored: e.currentTarget.checked })}
                      />
                      Require Constructor Proctor
                    </label>
                  )}
                  <label>
                    Capacity
                    <input
                      type="number"
                      min="1"
                      value={room.capacity}
                      onInput={(e) => patch({ capacity: Number(e.currentTarget.value) })}
                    />
                  </label>
                  {(
                    [
                      ["opens", "Entry opens"],
                      ["lastStart", "Last entry"],
                      ["close", "Fixed close (optional)"],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key}>
                      {label}
                      <input
                        type="datetime-local"
                        value={room[key]}
                        onInput={(e) => patch({ [key]: e.currentTarget.value })}
                      />
                    </label>
                  ))}
                  <label class="plan-wide">
                    {room.mode === "remote" ? "Remote instructions" : "Location and instructions"}
                    <input
                      value={room.instructions}
                      onInput={(e) => patch({ instructions: e.currentTarget.value })}
                    />
                  </label>
                  <button
                    type="button"
                    class="secondary-action"
                    onClick={() => {
                      update({ ...plan, rooms: plan.rooms.filter((_, i) => i !== selected) });
                      choose(0);
                      setPaste("");
                    }}
                  >
                    Remove sitting
                  </button>
                </div>
                <details>
                  <summary>Supervisors · {room.supervisors.length}</summary>
                  {!view.supervisors.length && (
                    <p>Grant an invigilator access to this assignment to list them here.</p>
                  )}
                  {[...new Set([...view.supervisors.map((s) => s.id), ...room.supervisors])].map(
                    (s) => (
                      <label key={s}>
                        <input
                          type="checkbox"
                          checked={room.supervisors.includes(s)}
                          onChange={(e) =>
                            patch({
                              supervisors: e.currentTarget.checked
                                ? [...room.supervisors, s]
                                : room.supervisors.filter((x) => x !== s),
                            })
                          }
                        />
                        {view.supervisors.find((x) => x.id === s)?.name ?? "Unavailable · " + s}
                      </label>
                    ),
                  )}
                </details>
                <details>
                  <summary>Import placements</summary>
                  <label>
                    Student IDs, one per line
                    <textarea value={paste} onInput={(e) => setPaste(e.currentTarget.value)} />
                  </label>
                  <button
                    type="button"
                    class="secondary-action"
                    onClick={() => patch({ learners: paste.split(/[\s,]+/).filter(Boolean) })}
                  >
                    Replace sitting list
                  </button>
                  <button
                    type="button"
                    class="secondary-action"
                    onClick={() =>
                      patch({ learners: [...new Set(room.learners.filter((id) => names.has(id)))] })
                    }
                  >
                    Remove unknown and repeated IDs
                  </button>
                </details>
              </>
            )}
            <details open={!!plan.originalId}>
              <summary>Absence makeup</summary>
              <label>
                Original exam
                <select
                  value={plan.originalId}
                  onChange={(e) =>
                    update({ ...plan, originalId: e.currentTarget.value, gradePolicy: "" })
                  }
                >
                  <option value="">Independent exam</option>
                  {originals.map((a) => (
                    <option key={a.assignmentId} value={a.assignmentId}>
                      {a.title}
                    </option>
                  ))}
                </select>
              </label>
              {plan.originalId && (
                <label>
                  <input
                    type="checkbox"
                    checked={plan.gradePolicy === "absence-only"}
                    onChange={(e) =>
                      update({
                        ...plan,
                        gradePolicy: e.currentTarget.checked ? "absence-only" : "",
                      })
                    }
                  />
                  Use this result only for an absence. Preserve existing grades.
                </label>
              )}
            </details>
            <h3>Student placements</h3>
            <div class="plan-controls">
              <input
                type="search"
                aria-label="Find student"
                placeholder="Name or ID"
                value={query}
                onInput={(e) => search(e.currentTarget.value)}
              />
              <select
                aria-label="Roster section"
                value={group}
                onChange={(e) => setGroup(e.currentTarget.value)}
              >
                <option value="">All sections</option>
                {view.sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <label>
                <input
                  type="checkbox"
                  checked={unplaced}
                  onChange={(e) => filter(e.currentTarget.checked)}
                />{" "}
                Unassigned
              </label>
              {room && (
                <button
                  type="button"
                  class="secondary-action"
                  disabled={!matches.length}
                  onClick={() =>
                    assign(
                      matches.map((p) => p.id),
                      selected,
                    )
                  }
                >
                  Move {matches.length} to {room.name || "sitting"}
                </button>
              )}
            </div>
            {person && (
              <div class="plan-preview">
                <strong>{person.name}</strong>
                {person.seat ? (
                  <SittingSummary seat={person.seat} />
                ) : (
                  <p>Check schedule to preview entry.</p>
                )}
                <small>{person.adjustments.join(" · ")}</small>
              </div>
            )}
            <div class="plan-roster" tabIndex={-1}>
              <table>
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Sitting</th>
                    <th>Time</th>
                    <th>Attendance</th>
                  </tr>
                </thead>
                <tbody>
                  {matches.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <button
                          type="button"
                          aria-expanded={preview === p.id}
                          onClick={() => select(preview === p.id ? "" : p.id)}
                        >
                          {p.name}
                        </button>
                        <details>
                          <summary>Learner ID</summary>
                          {p.id}
                        </details>
                      </td>
                      <td>
                        <select
                          aria-label={"Sitting for " + p.name}
                          value={plan.rooms.findIndex((r) => r.learners.includes(p.id))}
                          onChange={(e) => assign([p.id], Number(e.currentTarget.value))}
                        >
                          <option value="-1">Unassigned</option>
                          {plan.rooms.map((r, i) => (
                            <option key={i} value={i}>
                              {r.name || "Sitting " + (i + 1)}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>{p.seat ? duration(p.seat.seconds) : "—"}</td>
                      <td>
                        {p.attendance} {p.makeup}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {view.changes.map((change, i) => (
              <details key={i}>
                <summary>
                  {new Date(change.at).toLocaleString()} · {change.actor} · {change.affected.length}{" "}
                  need updated instructions
                </summary>
                <p>
                  {change.reason && <strong>{change.reason} · </strong>}
                  {change.affected.map((id) => names.get(id) ?? id).join(", ") ||
                    "No student changes"}
                </p>
              </details>
            ))}
          </fieldset>
        )}
      </dialog>
    </>
  );
}
