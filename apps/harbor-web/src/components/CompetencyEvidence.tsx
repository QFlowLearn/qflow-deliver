import { AnnualEvidence } from "./AnnualEvidence";
import { useState, useRef } from "preact/hooks";
import {
  comparison,
  competencyKey,
  evidenceDefinitions,
  observed,
  type EvidenceCatalog,
  type EvidenceFilter,
  type EvidenceRow,
  type EvidenceWorkspace,
} from "@harbor/attempt-protocol";
import { useHarborRuntime } from "@/lib/harbor-runtime";
import { loadEvidenceCatalog, compareEvidence, exportEvidence } from "@/lib/runtime-session";
import { downloadBlobFile } from "@/lib/harbor-runtime/downloads";

export function CompetencyEvidence({ assignmentId }: { assignmentId: string }) {
  const runtime = useHarborRuntime();
  const dialog = useRef<HTMLDialogElement>(null);
  const [annual, setAnnual] = useState(false);
  const [catalog, setCatalog] = useState<EvidenceCatalog>();
  const [error, setError] = useState("");
  async function open() {
    setAnnual(false);
    dialog.current?.showModal();
    setError("");
    setCatalog(undefined);
    try {
      setCatalog(await loadEvidenceCatalog());
    } catch (e) {
      setError(String(e));
    }
  }
  return (
    <>
      {runtime.instructorAssignmentCapabilities.value?.canReadResults && (
        <button type="button" class="secondary-action" onClick={() => void open()}>
          Competency evidence
        </button>
      )}
      <dialog class="exam-review evidence-dialog" aria-label="Competency evidence" ref={dialog}>
        <header>
          <h2>{annual ? "Annual review" : "Competency evidence"}</h2>
          {catalog?.annualAccess && (
            <button class="secondary-action" type="button" onClick={() => setAnnual(!annual)}>
              {annual ? "Assessment comparison" : "Annual review"}
            </button>
          )}
          <button class="secondary-action" type="button" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </header>
        {error ? (
          <p role="alert">{error}</p>
        ) : catalog ? (
          annual ? (
            <AnnualEvidence catalog={catalog} />
          ) : (
            <EvidenceForm catalog={catalog} assignmentId={assignmentId} />
          )
        ) : (
          <p role="status">Loading assessments…</p>
        )}
      </dialog>
    </>
  );
}
function EvidenceForm({
  catalog,
  assignmentId,
}: {
  catalog: EvidenceCatalog;
  assignmentId: string;
}) {
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const [filter, setFilter] = useState<EvidenceFilter>({
    assignmentIds: catalog.assignments.filter((a) => a.id === assignmentId).map((a) => a.id),
    section: null,
    policy: "latest",
    from: today.slice(0, 4) + "-01-01",
    to: today,
    competency: "",
  });
  const [data, setData] = useState<EvidenceWorkspace>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const choices = catalog.assignments.filter(
    (a) => !filter.section || a.sections.includes(filter.section),
  );
  const visible = choices
    .filter((a) => a.title.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => Number(b.id === assignmentId) - Number(a.id === assignmentId));
  const picked = choices.filter((a) => filter.assignmentIds.includes(a.id));
  const standards = new Map(
    picked.flatMap((a) => a.competencies).map((c) => [competencyKey(c), c]),
  );
  function update(change: Partial<EvidenceFilter>) {
    setData(undefined);
    setError("");
    setFilter({ ...filter, ...change });
  }
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await task();
    } finally {
      setBusy(false);
    }
  }
  function download(id?: string) {
    return run(async () => {
      downloadBlobFile(await exportEvidence(filter, id));
      if (!id) setData(await compareEvidence(filter));
    }).catch((e) => setError(String(e)));
  }
  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => setData(await compareEvidence(filter))).catch((e) => setError(String(e)));
        }}
      >
        <fieldset disabled={busy}>
          <div class="evidence-fields">
            <label>
              From (UTC)
              <input
                required
                type="date"
                value={filter.from}
                max={filter.to}
                onInput={(e) => update({ from: e.currentTarget.value })}
              />
            </label>
            <label>
              Through (UTC)
              <input
                required
                type="date"
                value={filter.to}
                min={filter.from}
                onInput={(e) => update({ to: e.currentTarget.value })}
              />
            </label>
            <label>
              Cohort
              <select
                value={filter.section ?? ""}
                onChange={(e) => {
                  const section = e.currentTarget.value || null;
                  update({
                    section,
                    assignmentIds: picked
                      .filter((a) => !section || a.sections.includes(section))
                      .map((a) => a.id),
                    competency: "",
                  });
                }}
              >
                <option value="">All participants</option>
                {catalog.sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Submission per learner
              <select
                value={filter.policy}
                onChange={(e) =>
                  update({ policy: e.currentTarget.value === "first" ? "first" : "latest" })
                }
              >
                <option value="latest">Latest scored</option>
                <option value="first">First scored</option>
              </select>
            </label>
          </div>
          <details open={!data}>
            <summary>
              Assessments ({picked.length} of {choices.length})
            </summary>
            <input
              type="search"
              aria-label="Find assessments"
              placeholder="Find assessments"
              value={query}
              onInput={(e) => setQuery(e.currentTarget.value)}
            />
            <div class="evidence-choices">
              {visible.map((a) => (
                <label key={a.id}>
                  <input
                    type="checkbox"
                    checked={filter.assignmentIds.includes(a.id)}
                    onChange={(e) =>
                      update({
                        assignmentIds: e.currentTarget.checked
                          ? [...filter.assignmentIds, a.id]
                          : filter.assignmentIds.filter((id) => id !== a.id),
                        competency: "",
                      })
                    }
                  />
                  <span>
                    {a.title}
                    <small>
                      {a.competencies.length}{" "}
                      {a.competencies.length === 1 ? "competency" : "competencies"} · {a.unmapped}{" "}
                      unmapped
                    </small>
                  </span>
                </label>
              ))}
            </div>
          </details>
          <div class="report-tools">
            <label>
              Competency
              <select
                required
                value={filter.competency}
                onChange={(e) => update({ competency: e.currentTarget.value })}
              >
                <option value="">
                  {standards.size ? "Select a competency" : "No stable mappings in this selection"}
                </option>
                {[...standards].map(([key, s]) => (
                  <option key={key} value={key}>
                    {[s.id, s.label, s.provider, s.version, s.uri].filter(Boolean).join(" · ")}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" class="primary-action" disabled={!filter.competency}>
              Compare assessments
            </button>
          </div>
        </fieldset>
      </form>
      {busy && <p role="status">Preparing evidence…</p>}
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <div class="report-tools">
            <h3>
              {data.standard.id} · {data.cohort}
            </h3>
            <button
              type="button"
              class="secondary-action"
              disabled={busy}
              onClick={() => void download()}
            >
              Export evidence packet
            </button>
          </div>
          <div class="evidence-table" role="region" aria-label="Assessment comparison" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  {[
                    "Assessment",
                    "Learners",
                    "Items",
                    "Scored",
                    "Earned",
                    "Possible",
                    "Observed",
                    "Excluded",
                    "Missing",
                  ].map((h) => (
                    <th key={h} scope="col">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.assignmentId}>
                    <th scope="row">{r.title}</th>
                    <td>{r.counts?.learners ?? "—"}</td>
                    <td>{r.aligned}</td>
                    <td>{r.counts?.observations ?? "—"}</td>
                    <td>{r.counts?.earned ?? "—"}</td>
                    <td>{r.counts?.possible ?? "—"}</td>
                    <td>
                      <strong>
                        {r.counts?.possible ? observed(r.counts)!.toFixed(2) + "%" : r.status}
                      </strong>
                    </td>
                    <td>{r.counts?.excluded ?? "—"}</td>
                    <td>{r.counts?.missing ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {comparison(data.rows) && <p>{comparison(data.rows)}</p>}
          <h3>Evidence sources</h3>
          {data.rows.map((r) => (
            <Source key={r.assignmentId} row={r} />
          ))}
          <details>
            <summary>Method · Minimum group of {catalog.minimum}</summary>
            {evidenceDefinitions.map((s) => (
              <p key={s}>{s}</p>
            ))}
          </details>
          <details>
            <summary>Program actions ({data.actions.length})</summary>
            {data.actions.map((a, i) => (
              <p key={i}>
                {a.date.slice(0, 10)} · {a.role} · {a.action} ·{" "}
                {catalog.assignments.find((v) => v.id === a.followUp)?.title}
              </p>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const values = new FormData(form);
                const text = (name: string) => {
                  const value = values.get(name);
                  return typeof value === "string" ? value : "";
                };
                run(async () => {
                  setData(
                    await compareEvidence(filter, {
                      action: text("action"),
                      role: text("role"),
                      followUp: text("followUp"),
                    }),
                  );
                  form.reset();
                }).catch((e) => setError(String(e)));
              }}
            >
              <label>
                Program action
                <textarea required name="action" maxLength={1000} />
              </label>
              <div class="evidence-fields">
                <label>
                  Responsible role
                  <input required name="role" maxLength={120} />
                </label>
                <label>
                  Follow-up assessment
                  <select required name="followUp">
                    <option value="">Select assessment</option>
                    {catalog.assignments.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.title}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="submit" class="primary-action" disabled={busy}>
                  Record action
                </button>
              </div>
            </form>
          </details>
          {!!data.packets.length && (
            <details>
              <summary>Saved packets ({data.packets.length})</summary>
              {data.packets.map((p) => (
                <p key={p.id}>
                  <button
                    type="button"
                    class="secondary-action"
                    disabled={busy}
                    onClick={() => void download(p.id)}
                  >
                    Download {p.date}
                  </button>
                </p>
              ))}
            </details>
          )}
        </>
      )}
    </>
  );
}
function Source({ row: r }: { row: EvidenceRow }) {
  return (
    <details>
      <summary>
        {r.title} · {r.status} · {r.unmapped} unmapped · {r.incompatible} incompatible
      </summary>
      {r.followUp && <p>{r.followUp}</p>}
      <p>
        Version {r.version}
        {r.first && " · " + r.first.slice(0, 10) + " to " + r.last?.slice(0, 10)}
      </p>
      {!!r.unmappedItems.length && <p>Unmapped inventory items · {r.unmappedItems.join(", ")}</p>}
      {!!r.incompatibleItems.length && (
        <p>Incompatible inventory items · {r.incompatibleItems.join(", ")}</p>
      )}
      {r.report && (
        <p>
          Performance report {r.report.id} · Edition {r.report.edition} · Approved{" "}
          {r.report.approvedAt.slice(0, 10)} · {r.report.role} · {r.report.revisions} score
          revisions · {r.report.changed ? "Results changed since approval" : "No later results"}
        </p>
      )}
      {r.items.map((i) => (
        <p key={i.number}>
          Inventory item {i.number} · {i.observations} scored ·{" "}
          {i.possible ? i.earned + " / " + i.possible + " points" : "No scored points"} ·{" "}
          {i.excluded} excluded · {i.missing} missing
          {!!i.revisions.length && (
            <small>
              Original credit · {i.originalEarned} / {i.originalPossible} points
            </small>
          )}
          {i.revisions.map((v) => (
            <small key={v.id}>
              {v.action.replaceAll("-", " ")} · {v.status} · {v.date.slice(0, 10)} · {v.id}
            </small>
          ))}
        </p>
      ))}
    </details>
  );
}
