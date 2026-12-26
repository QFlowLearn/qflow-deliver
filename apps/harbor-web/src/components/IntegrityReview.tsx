import { useRef, useState } from "preact/hooks";
import type { TargetedEvent } from "preact";
import {
  disclosureText,
  dispositions,
  type IntegrityDesk,
  type IntegrityEvidence,
} from "@harbor/attempt-protocol";
import { integrityDesk, integrityCopy } from "@/lib/runtime-session";
import { Supervision } from "./Supervision";
import "./integrity.css";

const date = (at: string) => new Date(at).toLocaleString();
function Bursts({ rows }: { rows: IntegrityDesk["bursts"] }) {
  return rows.length ? (
    <details open>
      <summary>Grouped server receipts</summary>
      <p>Receipt times can cluster after reconnection. They do not measure answer speed.</p>
      {rows.map((r) => (
        <p key={r.minute}>
          {r.minute} · {r.count} submissions
        </p>
      ))}
    </details>
  ) : null;
}
function Evidence({ data }: { data: IntegrityEvidence }) {
  const pair = data.comparison;
  return (
    <>
      {pair && (
        <>
          <h3>
            {pair.answered
              ? pair.matches + " / " + pair.answered + " comparable answers match"
              : "No comparable answered questions"}
          </h3>
          <p>
            {pair.correct} correct matches · {pair.errors} shared errors · {pair.omitted} omitted
            pairs · {pair.excluded} excluded · {pair.uniqueLeft} / {pair.uniqueRight} nonshared
          </p>
          <p>
            Grouped by stimulus · {pair.matchingGroups} / {pair.groups} units match across all
            comparable answers.
          </p>
          <details open={pair.errors > 0}>
            <summary>Question comparison</summary>
            <p>
              Single choices by response identity. Frequencies use eligible answers from{" "}
              {data.population} submissions across the selected exams.
            </p>
            <table>
              <thead>
                <tr>
                  <th>A / B</th>
                  <th>Result</th>
                  <th>Shared stimulus</th>
                  <th>Same error in cohort</th>
                </tr>
              </thead>
              <tbody>
                {pair.lines.map((line, i) => (
                  <tr key={i}>
                    <td>
                      {line.left ?? "—"} / {line.right ?? "—"}
                      <small>{line.revision.slice(0, 10)}</small>
                    </td>
                    <td>{line.outcome}</td>
                    <td>{line.group || "—"}</td>
                    <td>
                      {line.frequency
                        ? line.frequency.same +
                          " / " +
                          line.frequency.answered +
                          " (" +
                          Math.round((100 * line.frequency.same) / line.frequency.answered) +
                          "%)"
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
      <Bursts rows={data.bursts} />
      {data.provider.map((v) => (
        <p key={v}>Provider · {v}</p>
      ))}
      <details>
        <summary>Timeline · {data.timeline.length}</summary>
        <p>
          Device times may differ from the server clock. A replay shows queued work arriving, not
          the exact time a connection returned.
        </p>
        <table>
          <thead>
            <tr>
              <th>Recorded activity</th>
              <th>Event</th>
              <th>Server receipt</th>
            </tr>
          </thead>
          <tbody>
            {data.timeline.map((v, i) => (
              <tr key={i}>
                <td>{date(v.at)}</td>
                <td>
                  {v.event}
                  <small>{v.subject}</small>
                </td>
                <td>{v.received ? date(v.received) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <details>
        <summary>Versions, corrections and exposure</summary>
        <p>
          {data.method} · {data.forms.join(", ")}
        </p>
        {data.corrections.map((v) => (
          <p key={v}>{v}</p>
        ))}
        <p>
          Shared published items indicate possible exposure. They do not prove a student viewed an
          item.
        </p>
        {data.exposure.map((v) => (
          <p key={v.form}>
            {v.form} · {v.shared} shared
          </p>
        ))}
      </details>
    </>
  );
}

export function IntegrityReview({ id, title }: { id: string; title: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [desk, set] = useState<IntegrityDesk>(),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [action, choose] = useState("");
  const detail = desk?.detail,
    record = detail?.record,
    last = detail?.history.at(-1),
    decision = detail?.history.filter((h) => h.snapshot).at(-1);
  const closed = record?.stage === "Closed" || record?.stage === "Referred";
  const mine = record?.owner === desk?.actor;
  const local = desk?.attempts.filter((a) => a.assignment === id) ?? [];
  const person = (key: string) => desk?.reviewers.find((p) => p.id === key)?.name ?? key;
  const selected = local.find((a) => a.id === last?.first_attempt);
  function load(key?: string, command?: Record<string, unknown>) {
    execute(key, command).catch((e) => fail(String(e)));
  }
  async function execute(key?: string, command?: Record<string, unknown>) {
    wait(true);
    fail("");
    try {
      if (command?.action === "download" && key) {
        const url = URL.createObjectURL(await integrityCopy(id, key));
        const a = document.createElement("a");
        a.href = url;
        a.download = "review.txt";
        a.click();
        URL.revokeObjectURL(url);
        command = undefined;
      }
      set(await integrityDesk(id, key, command));
      choose("");
    } catch (e) {
      fail(e instanceof Error ? e.message : "Unable to load review.");
      if (!command) set(undefined);
    } finally {
      wait(false);
    }
  }
  function submit(e: TargetedEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget));
    const source = desk?.sources[Number(values.origin)];
    const button = e instanceof SubmitEvent ? e.submitter : null;
    if (button instanceof HTMLButtonElement && button.value === "preview") {
      return load(undefined, { action: "preview", first: values.first, second: values.second });
    }
    return load(record?.id, {
      ...values,
      caseId: record?.id,
      source: source?.source ?? "Submission",
      reference: source?.id,
    });
  }
  const scope = (
    <div class="integrity-fields">
      {["first", "second"].map((field, i) => (
        <label key={field}>
          {i ? "Compare with" : "Submission"}
          <select
            name={field}
            defaultValue={(i ? last?.second_attempt : last?.first_attempt) ?? ""}
          >
            <option value="">None</option>
            {(i ? desk?.attempts : local)?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.title} · {date(a.submitted)} · {a.id.slice(-6)}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
  const reason = (
    <label>
      Internal rationale
      <textarea name="reason" required maxLength={1000} rows={2} />
    </label>
  );
  const actions: Record<string, string> = {};
  if (desk && record) {
    if (mine) {
      if (record.stage === "Intake") actions.triage = "Begin triage";
      if (record.stage === "Triage") actions.review = "Begin review";
      if (record.stage === "Under review" || record.stage === "Appeal")
        actions.decide = "Record decision";
      if (!closed && record.stage !== "Appeal") actions.scope = "Change submissions";
      if (closed && !detail?.changes.length && last?.action !== "Approved disclosure")
        actions.approve = "Approve disclosure";
      if (!closed) actions.conflict = "Disclose conflict and reassign";
    }
    if (mine || desk.admin || !desk.reviewers.some((p) => p.id === record.owner)) {
      if (closed) actions.appeal = "Open independent appeal";
      else actions.reassign = "Reassign";
    }
  }
  return (
    <>
      <button
        type="button"
        class="secondary-action"
        onClick={() => {
          dialog.current?.showModal();
          return load();
        }}
      >
        Integrity review
      </button>
      <dialog
        ref={dialog}
        aria-label="Integrity review"
        class="exam-plan integrity"
        onClose={() => set(undefined)}
      >
        <header>
          <h2>Integrity review</h2>
          <div class="card-actions">
            {record && (
              <button type="button" class="secondary-action" onClick={() => load()}>
                All cases
              </button>
            )}
            <button
              type="button"
              class="secondary-action"
              disabled={busy}
              onClick={() => load(record?.id)}
            >
              Refresh
            </button>
            <button type="button" class="secondary-action" onClick={() => dialog.current?.close()}>
              Close
            </button>
          </div>
        </header>
        {error && <p role="alert">{error}</p>}
        {busy && <p role="status">Loading review…</p>}
        {desk && (
          <fieldset disabled={busy} key={last?.id ?? "overview"}>
            {detail && record ? (
              <>
                <h3>
                  {record.stage} · {record.source}
                </h3>
                <p>
                  Case {record.id.slice(-6)} · {person(record.owner)} · Opened {date(record.opened)}
                </p>
                {decision && (
                  <p>
                    <strong>
                      {decision.action} · {decision.disposition}
                    </strong>{" "}
                    · {date(decision.at)}
                  </p>
                )}
                {record.source !== "Submission" && (
                  <p>
                    {desk.sources.find(
                      (s) => s.source === record.source && s.id === record.reference,
                    )?.label ?? record.reference}
                  </p>
                )}
                <p>{detail.history[0].rationale}</p>
                {selected && (
                  <p>
                    A · {selected.name} · {date(selected.submitted)} · {selected.id.slice(-6)}
                  </p>
                )}
                {last?.second_attempt && (
                  <p>
                    B · {desk.attempts.find((a) => a.id === last.second_attempt)?.name} ·{" "}
                    {last.second_attempt.slice(-6)}
                  </p>
                )}
                {!!detail.changes.length && (
                  <p role="alert">
                    Review needed · Changed evidence — {detail.changes.join(", ")}. Prior decision
                    preserved.
                  </p>
                )}
                <Evidence data={detail.current} />
                {selected && detail.current.provider.length > 0 && (
                  <Supervision id={id} title={title} provider={selected.learner} />
                )}
                <details>
                  <summary>Case history · {detail.history.length}</summary>
                  <p>
                    Source {record.reference} · Retain until {date(record.expires)}
                  </p>
                  {detail.history.map((e) => (
                    <article key={e.id}>
                      <strong>
                        {e.action} {e.disposition}
                      </strong>
                      <small>
                        {date(e.at)} · {person(e.actor)} · Owner {person(e.owner)}
                      </small>
                      <p>{e.rationale}</p>
                      {e.snapshot && (
                        <details>
                          <summary>Evidence at decision #{e.id}</summary>
                          <small>{e.snapshot.attempts.join(" · ")}</small>
                          <Evidence data={e.snapshot} />
                        </details>
                      )}
                    </article>
                  ))}
                </details>
                <details>
                  <summary>Access history</summary>
                  {detail.access.map((e, i) => (
                    <p key={i}>
                      {date(e.at)} · {person(e.actor)} · {e.operation}
                    </p>
                  ))}
                </details>
                {last?.action === "Approved disclosure" && !detail.changes.length && (
                  <button
                    type="button"
                    class="secondary-action"
                    onClick={() => load(record.id, { action: "download" })}
                  >
                    Download approved copy
                  </button>
                )}
                {!!Object.keys(actions).length && (
                  <form onSubmit={submit}>
                    <label>
                      Next action
                      <select
                        name="action"
                        required
                        value={action}
                        onChange={(e) => choose(e.currentTarget.value)}
                      >
                        <option value="">Choose action</option>
                        {Object.entries(actions).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </label>
                    {action && (
                      <>
                        {action === "scope" && scope}
                        {["appeal", "reassign", "conflict"].includes(action) && (
                          <label>
                            New reviewer
                            <select required name="owner">
                              <option value="">Choose reviewer</option>
                              {desk.reviewers
                                .filter((p) => p.id !== record.owner)
                                .map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name}
                                  </option>
                                ))}
                            </select>
                          </label>
                        )}
                        {action === "decide" && (
                          <label>
                            Disposition
                            <select name="disposition" required>
                              <option value="">Choose disposition</option>
                              {dispositions.map((d) => (
                                <option key={d}>{d}</option>
                              ))}
                            </select>
                          </label>
                        )}
                        {action === "approve" && decision && (
                          <pre>{disclosureText(record.id, decision)}</pre>
                        )}
                        {reason}
                        {["approve", "decide"].includes(action) && (
                          <label class="integrity-check">
                            <input type="checkbox" name="checked" value="yes" required />
                            {action === "approve"
                              ? "Approve only the displayed copy"
                              : "I reviewed exclusions, timing and alternative explanations"}
                          </label>
                        )}
                        <button type="submit" class="primary-action">
                          {actions[action]}
                        </button>
                      </>
                    )}
                  </form>
                )}
              </>
            ) : (
              <>
                <h3>{title}</h3>
                <p>
                  {local.length} {local.length === 1 ? "submission" : "submissions"} ·{" "}
                  {desk.sources.length} reported {desk.sources.length === 1 ? "event" : "events"} ·{" "}
                  {desk.cases.length} {desk.cases.length === 1 ? "case" : "cases"}
                </p>
                <Bursts rows={desk.bursts} />
                {desk.cases.map((r) => (
                  <button type="button" class="integrity-row" key={r.id} onClick={() => load(r.id)}>
                    <strong>
                      {r.source} · {r.stage} · {r.id.slice(-6)}
                    </strong>
                    <span>
                      {person(r.owner)} · {date(r.opened)}
                    </span>
                  </button>
                ))}
                {desk.days ? (
                  <details open={!desk.cases.length}>
                    <summary>Inspect submissions or open a case</summary>
                    <form onSubmit={submit}>
                      <input type="hidden" name="action" value="open" />
                      <label>
                        Source
                        <select name="origin">
                          <option value="-1">Submission</option>
                          {desk.sources.map((s, i) => (
                            <option key={i} value={i}>
                              {s.source} · {s.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      {scope}
                      <button class="secondary-action" type="submit" value="preview" formNoValidate>
                        Inspect evidence
                      </button>
                      {desk.preview && (
                        <section>
                          <h3>Evidence preview</h3>
                          <p>
                            {desk.preview.attempts
                              .map(
                                (k) =>
                                  desk.attempts.find((a) => a.id === k)?.name + " · " + k.slice(-6),
                              )
                              .join(" / ")}
                          </p>
                          <Evidence data={desk.preview} />
                        </section>
                      )}
                      {reason}
                      <button class="primary-action" type="submit">
                        Open case
                      </button>
                    </form>
                  </details>
                ) : (
                  <p>Administrator setup required before intake.</p>
                )}
                <details>
                  <summary>Submission coverage</summary>
                  <p>
                    Answered choice items with full or zero credit, before checking exact revisions
                    and repeated placements.
                  </p>
                  {local.map((r) => (
                    <p key={r.id}>
                      {r.name} · {date(r.submitted)} · {r.eligible} / {r.items}
                    </p>
                  ))}
                </details>
                {desk.admin && (
                  <details open={!desk.days}>
                    <summary>Institutional retention</summary>
                    <form onSubmit={submit}>
                      <input type="hidden" name="action" value="retention" />
                      <label>
                        Days to retain new cases across the institution
                        <input
                          type="number"
                          required
                          name="days"
                          min={1}
                          max={3650}
                          defaultValue={desk.days ?? ""}
                        />
                      </label>
                      <button type="submit" class="secondary-action">
                        Save retention
                      </button>
                    </form>
                  </details>
                )}
              </>
            )}
          </fieldset>
        )}
      </dialog>
    </>
  );
}
