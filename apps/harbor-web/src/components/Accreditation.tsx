import { useEffect, useState } from "preact/hooks";
import type { TargetedEvent } from "preact";
import {
  frameworkTemplate,
  evidenceKinds,
  type AccreditationWorkspace as Desk,
  type RegisterRow,
} from "@harbor/attempt-protocol";
import { accreditationRequest, accreditationDownload } from "@/lib/runtime-session";
import { downloadBlobFile } from "@/lib/harbor-runtime/downloads";
import "./accreditation.css";

type Submit = (e: TargetedEvent<HTMLFormElement>) => void;
function Input({
  name,
  label,
  type = "text",
  value,
}: {
  name: string;
  label: string;
  type?: string;
  value?: string;
}) {
  return (
    <label>
      {label}
      <input required type={type} name={name} defaultValue={value} />
    </label>
  );
}
function CycleForm({ desk, submit }: { desk: Desk; submit: Submit }) {
  const [previous, select] = useState(desk.cycle?.id ?? "");
  return (
    <form onSubmit={submit}>
      <h3>New review cycle</h3>
      <div class="campus-fields">
        <Input name="name" label="Cycle name" />
        <Input name="edition" label="Framework edition" />
        <Input name="reference" label="Original source reference" />
        <Input name="from" label="Effective from" type="date" />
        <Input name="to" label="Effective through" type="date" />
        <Input name="checkpoints" label="Checkpoints (YYYY-MM-DD, comma separated)" />
        <Input name="cohort" label="Cohort scope" />
        <Input name="committee" label="Committee" />
        <Input name="owner" label="Coordinator" />
        <Input name="due" label="Review due" type="date" />
        <label>
          Target (%)
          <input required name="target" type="number" min={0} max={100} step=".01" />
        </label>
        <label>
          Previous cycle
          <select name="previous" value={previous} onChange={(e) => select(e.currentTarget.value)}>
            <option value="">None</option>
            {desk.cycles.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.edition}
              </option>
            ))}
          </select>
        </label>
        {previous && <Input name="reason" label="Crosswalk rationale" />}
      </div>
      <label>
        Requirements · tab-separated rows
        <textarea
          rows={6}
          name="raw"
          spellcheck={false}
          required
          defaultValue={frameworkTemplate}
        />
      </label>
      <p>Evidence types · {evidenceKinds.join(", ")}</p>
      <div class="card-actions">
        <button class="secondary-action" type="submit" value="preview">
          Preview import
        </button>
        <button
          type="button"
          class="secondary-action"
          onClick={() =>
            downloadBlobFile({ filename: "requirements.tsv", blob: new Blob([frameworkTemplate]) })
          }
        >
          Template
        </button>
      </div>
      {desk.preview && (
        <div class="register-preview">
          <h3>{desk.preview.requirements.length} requirements</h3>
          {desk.preview.errors.map((v, i) => (
            <p role="alert" key={i}>
              {v}
            </p>
          ))}
          {desk.preview.changes.map((v, i) => (
            <p key={i}>{v}</p>
          ))}
          {!desk.preview.errors.length && (
            <button class="primary-action" name="approved" value="create" type="submit">
              Approve framework and crosswalk
            </button>
          )}
        </div>
      )}
    </form>
  );
}
function RequirementPanel({ row, desk, submit }: { row: RegisterRow; desk: Desk; submit: Submit }) {
  const [action, choose] = useState(""),
    [source, pick] = useState("");
  const cycle = desk.cycle!,
    chair = desk.role === "Chair";
  const commands = ["Link", "Map"];
  if (chair)
    commands.push(
      "Assign",
      "Accept",
      "Return evidence",
      "Finding",
      "Return action",
      "Implemented",
      "Monitor",
      "Close",
    );
  if (row.finding) commands.push("Submit action");
  const maps = row.history.filter((e) => e.action === "Map");
  const options = desk.sources.map((s) => (
    <option value={s.id} key={s.id}>
      {s.kind} · {s.label} · {s.date}
      {s.issue ? " · " + s.issue : s.replacement ? " · Replaced" : ""}
    </option>
  ));
  const checkpoint = (
    <label>
      Measurement checkpoint
      <select name="checkpoint">
        {cycle.checkpoints.map((p) => (
          <option key={p} selected={p === cycle.checkpoints.at(-1)}>
            {p}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <section class="register-detail">
      <h2 tabIndex={-1}>
        {row.requirement.code} · {row.requirement.wording}
      </h2>
      <p>
        Required · {row.requirement.requires.join(", ")}
        {row.missing.length ? " · Still needed — " + row.missing.join(", ") : ""}
      </p>
      {row.revisit && <p role="alert">Supporting evidence changed. Review the signed decision.</p>}
      {row.measurement && <strong>{row.measurement}</strong>}
      {row.trend && <p>{row.trend}</p>}
      {maps.map((m) => (
        <p key={m.id}>
          {m.coverage} · {m.mapping} · {m.edition} · {m.reason}
        </p>
      ))}
      {row.links.map((l) => (
        <article key={l.entry.id}>
          <strong>
            {l.entry.checkpoint} · {l.entry.kind} · {l.status}
          </strong>
          <p>
            {l.source?.label ?? l.entry.reference ?? l.entry.source} · {l.entry.edition} ·{" "}
            {l.entry.access}
            {l.entry.expires ? " · Valid until " + l.entry.expires : ""}
          </p>
          <p>
            {l.why}
            {l.source && l.source.summary !== l.why ? " · " + l.source.summary : ""}
          </p>
        </article>
      ))}
      <form onSubmit={submit}>
        <input type="hidden" name="code" value={row.requirement.code} />
        <label>
          Record action
          <select
            name="action"
            value={action}
            onChange={(e) => {
              choose(e.currentTarget.value);
              pick("");
            }}
            required
          >
            <option value="">Choose action</option>
            {commands.map((v) => (
              <option key={v} value={v}>
                {v === "Link"
                  ? "Link evidence"
                  : v === "Implemented"
                    ? "Confirm implementation"
                    : v === "Map"
                      ? "Map coverage"
                      : v === "Accept"
                        ? "Accept evidence"
                        : v === "Close"
                          ? "Approve closure"
                          : v}
              </option>
            ))}
          </select>
        </label>
        {action && (
          <div key={action} class="register-form">
            <div class="campus-fields">
              {action === "Link" && (
                <>
                  <label>
                    Source
                    <select
                      name="source"
                      required
                      value={source}
                      onChange={(e) => pick(e.currentTarget.value)}
                    >
                      <option value="">Select evidence</option>
                      <option value="Document">Institutional reference</option>
                      {options}
                    </select>
                  </label>
                  {checkpoint}
                  <label>
                    Access
                    <select name="access">
                      <option>Committee</option>
                      <option>External</option>
                    </select>
                  </label>
                  {source === "Document" && (
                    <>
                      <Input name="reference" label="Permanent HTTPS link or record code" />
                      <Input name="edition" label="Document edition" />
                      <Input name="expires" label="Valid until" type="date" />
                    </>
                  )}
                </>
              )}
              {action === "Map" && (
                <>
                  <label>
                    Coverage
                    <select name="coverage">
                      <option>Taught</option>
                      <option>Assessed</option>
                      <option>Documentary</option>
                    </select>
                  </label>
                  <Input name="mapping" label="Competency, course or document code" />
                  <Input name="edition" label="Mapping edition" />
                </>
              )}
              {["Accept", "Return evidence"].includes(action) && (
                <label>
                  Linked evidence
                  <select required name="link">
                    <option value="">Select link</option>
                    {row.links.map((l) => (
                      <option key={l.entry.id} value={l.entry.id}>
                        {l.entry.checkpoint} · {l.source?.label ?? l.entry.reference} · {l.status}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {["Assign", "Finding"].includes(action) && (
                <Input name="owner" label="Responsible person" value={row.owner} />
              )}
              {["Assign", "Finding", "Monitor"].includes(action) && (
                <Input name="due" label="Due date" type="date" value={row.due} />
              )}
              {action === "Finding" && (
                <>
                  <Input name="plan" label="Planned change" />
                  <Input name="success" label="Success criterion" />
                  <Input name="expected" label="Expected evidence" />
                  {checkpoint}
                </>
              )}
            </div>
            <label>
              Rationale
              <textarea name="reason" maxLength={500} required rows={2} />
            </label>
            {["Finding", "Implemented", "Monitor", "Close"].includes(action) && (
              <label>
                External review summary (optional)
                <textarea name="publicSummary" maxLength={300} rows={2} />
              </label>
            )}
            <button class="primary-action" type="submit" value="record">
              Save action
            </button>
          </div>
        )}
      </form>
      <details open={!!row.finding}>
        <summary>Review history · {row.history.length}</summary>
        {[...row.history].reverse().map((e) => (
          <article key={e.id}>
            <strong>
              #{e.id} · {e.action} · {e.at.slice(0, 10)}
            </strong>
            <p>{e.reason}</p>
            <p>
              {[
                e.owner,
                e.coverage,
                e.mapping,
                e.edition,
                e.publicSummary,
                e.plan,
                e.success,
                e.expected,
                e.due,
                e.checkpoint,
                e.source,
                e.reference,
                e.origin,
                e.basis?.map((n) => "#" + n).join(", "),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <small>{e.actor}</small>
          </article>
        ))}
      </details>
    </section>
  );
}
export function Accreditation() {
  const [desk, set] = useState<Desk>(),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [filter, show] = useState(""),
    [code, select] = useState(""),
    [adding, add] = useState(false);
  const cycle = desk?.cycle,
    chair = desk?.role === "Chair",
    reader = desk?.role === "Reader";
  async function load(body: Record<string, unknown>) {
    wait(true);
    fail("");
    try {
      const view = await accreditationRequest({
        program: desk?.program,
        cycle: desk?.selected,
        ...body,
      });
      set(view);
      if (body.operation === "view" || body.operation === "create") {
        select("");
        show("");
        add(!view.cycle && view.role === "Chair");
      }
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
      if (body.operation === "view") set(undefined);
    } finally {
      wait(false);
    }
  }
  function run(body: Record<string, unknown>) {
    load(body).catch((e) => fail(String(e)));
  }
  useEffect(() => {
    accreditationRequest({ operation: "view" })
      .then((view) => {
        set(view);
        add(!view.cycle && view.role === "Chair");
      })
      .catch((e) => fail(String(e)));
  }, []);
  const submit: Submit = (e) => {
    e.preventDefault();
    const button = e instanceof SubmitEvent ? e.submitter : null;
    if (!(button instanceof HTMLButtonElement)) return;
    const operation = button.value;
    run({
      ...Object.fromEntries(new FormData(e.currentTarget)),
      operation,
      approved: operation === "create" ? "yes" : operation === "publish" ? "yes" : undefined,
      preview: operation === "create" ? JSON.stringify(desk?.preview) : undefined,
    });
  };
  const row = desk?.rows.find((r) => r.requirement.code === code);
  const refresh = { operation: "view" };
  return (
    <div class="register">
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">Loading register…</p>}
      {desk && (
        <fieldset disabled={busy}>
          <div class="campus-fields">
            <label>
              Program
              <select
                value={desk.program}
                onChange={(e) => run({ ...refresh, program: e.currentTarget.value, cycle: "" })}
              >
                {desk.programs.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            {!!desk.cycles.length && (
              <label>
                Review cycle
                <select
                  value={desk.selected}
                  onChange={(e) => run({ ...refresh, cycle: e.currentTarget.value })}
                >
                  {desk.cycles.map((c) => (
                    <option value={c.id} key={c.id}>
                      {c.name} · {c.edition}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div class="card-actions">
              <button type="button" class="secondary-action" onClick={() => run(refresh)}>
                Refresh
              </button>
              {chair && cycle && (
                <button class="secondary-action" type="button" onClick={() => add(!adding)}>
                  {adding ? "Back to register" : "New cycle"}
                </button>
              )}
            </div>
          </div>
          {adding && chair ? (
            <CycleForm desk={desk} submit={submit} key={desk.program} />
          ) : (
            cycle && (
              <>
                <div class="campus-title">
                  <h2>{cycle.name}</h2>
                  <span>
                    {cycle.cohort} · {cycle.committee} · Target {cycle.target}%
                  </span>
                </div>
                <details>
                  <summary>Framework and import receipt</summary>
                  <p>
                    {cycle.edition} · {cycle.reference} · {cycle.from} – {cycle.to}
                  </p>
                  <p>{cycle.checkpoints.join(" · ")}</p>
                  <p>
                    {cycle.reviewer} · {cycle.created.slice(0, 10)}
                  </p>
                  {cycle.receipt.changes.map((s, i) => (
                    <p key={i}>{s}</p>
                  ))}
                  <pre>{cycle.raw}</pre>
                </details>
                <label>
                  Evidence status
                  <select
                    value={filter}
                    onChange={(e) => {
                      show(e.currentTarget.value);
                      select("");
                    }}
                  >
                    <option value="">All requirements</option>
                    {[
                      "Missing",
                      "Stale",
                      "Incompatible",
                      "Suppressed",
                      "Awaiting approval",
                      "Sufficient",
                    ].map((g) => (
                      <option key={g}>{g}</option>
                    ))}
                  </select>
                </label>
                <div class="register-grid">
                  <table>
                    <thead>
                      <tr>
                        <th>Requirement</th>
                        <th>Owner and due date</th>
                        <th>Coverage</th>
                        <th>Last review</th>
                        <th>Next decision</th>
                      </tr>
                    </thead>
                    <tbody>
                      {desk.rows
                        .filter((r) => !filter || r.gaps.some((g) => g === filter))
                        .map((r) => {
                          const last = r.history.findLast((h) =>
                            ["Accept", "Close", "Monitor"].includes(h.action),
                          );
                          return (
                            <tr key={r.requirement.code}>
                              <th scope="row">
                                <button
                                  type="button"
                                  aria-pressed={code === r.requirement.code}
                                  onClick={() => {
                                    select(r.requirement.code);
                                    requestAnimationFrame(() =>
                                      document
                                        .querySelector<HTMLElement>(".register-detail h2")
                                        ?.focus(),
                                    );
                                  }}
                                >
                                  {r.requirement.code} · {r.requirement.wording}
                                </button>
                              </th>
                              <td>
                                {r.owner}
                                <small>{r.due}</small>
                              </td>
                              <td>
                                {r.gaps.join(", ")}
                                <small>{r.coverage}</small>
                              </td>
                              <td>
                                {last ? last.action + " · " + last.at.slice(0, 10) : "—"}
                                <small>{r.measurement}</small>
                              </td>
                              <td>
                                {r.next}
                                {r.finding && r.next !== "Closed" && (
                                  <small>{r.finding.reason}</small>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
                {row && (
                  <RequirementPanel
                    key={row.requirement.code + ":" + row.history.length}
                    row={row}
                    desk={desk}
                    submit={submit}
                  />
                )}
              </>
            )
          )}
          {!adding && (
            <>
              {chair && (
                <details>
                  <summary>Committee access</summary>
                  <form onSubmit={submit}>
                    <div class="campus-fields">
                      <Input label="Institutional account ID" name="actor" />
                      <label>
                        Role
                        <select name="role">
                          <option>Contributor</option>
                          <option>Reader</option>
                          <option>Revoke</option>
                        </select>
                      </label>
                      <button type="submit" value="member" class="secondary-action">
                        Update access
                      </button>
                    </div>
                  </form>
                  {desk.members.map((m) => (
                    <p key={m.actor}>
                      {m.actor} · {m.role}
                    </p>
                  ))}
                </details>
              )}
              <section>
                <h3>External review editions</h3>
                {chair && cycle && (
                  <form onSubmit={submit}>
                    <label class="register-check">
                      <input type="checkbox" required />
                      Approve framework wording, external summaries, public references and eligible
                      aggregates for external review
                    </label>
                    <button class="secondary-action" type="submit" value="publish">
                      Publish index
                    </button>
                  </form>
                )}
                {!desk.editions.length && <p>No published editions.</p>}
                {desk.editions.map((ed) => (
                  <button
                    type="button"
                    class="secondary-action"
                    key={ed.id}
                    onClick={() => {
                      fail("");
                      accreditationDownload(desk.program, desk.selected!, ed.id)
                        .then((blob) =>
                          downloadBlobFile({ filename: "review-" + ed.id + ".zip", blob }),
                        )
                        .catch((e) => fail(String(e)));
                    }}
                  >
                    Download · {new Date(ed.created).toLocaleString()}
                  </button>
                ))}
              </section>
              {!cycle && !reader && <p>No cycle available.</p>}
            </>
          )}
        </fieldset>
      )}
    </div>
  );
}
