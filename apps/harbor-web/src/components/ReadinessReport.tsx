import { useRef, useState } from "preact/hooks";
import { filterChecks, readinessCsv, nextStep, type CheckRow } from "@harbor/attempt-protocol";
import { readChecks } from "@/lib/runtime-session";
import { downloadTextFile } from "@/lib/harbor-runtime/downloads";
import "./readiness.css";

export function ReadinessReport({ id }: { id: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<{ rows: CheckRow[]; canArrange: boolean }>();
  const [error, setError] = useState("");
  const [sitting, setSitting] = useState("");
  const [status, setStatus] = useState("");
  const [issue, setIssue] = useState("");
  const [help, setHelp] = useState(false);
  async function load(command?: { learnerId: string; reason: string }) {
    setError("");
    try {
      setData(await readChecks(id, command));
    } catch {
      setData(undefined);
      setError("Could not load readiness. Check your access and refresh.");
    }
  }
  const rows = data?.rows ?? [];
  const filtered = filterChecks(rows, sitting, status, issue, help);
  function filter(
    label: string,
    key: "status" | "sitting" | "issue",
    value: string,
    set: (value: string) => void,
  ) {
    return (
      <label>
        {label}
        <select value={value} onChange={(e) => set(e.currentTarget.value)}>
          <option value="">All</option>
          {[...new Set([...rows.map((r) => r[key]), value])].filter(Boolean).map((v) => (
            <option key={v} value={v ?? ""}>
              {v}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <>
      <button
        type="button"
        class="secondary-action"
        onClick={() => {
          dialog.current?.showModal();
          return void load();
        }}
      >
        Device readiness
      </button>
      <dialog class="readiness report" ref={dialog} aria-label="Device readiness">
        <div class="check-actions">
          <h2>Device readiness</h2>
          <button type="button" onClick={() => void load()}>
            Refresh
          </button>
          <button type="button" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
        <div role="status">
          {error ||
            (data
              ? rows.filter((r) => r.status === "Ready").length +
                " of " +
                rows.length +
                " ready · " +
                filtered.length +
                " shown"
              : "Loading…")}
        </div>
        {data && (
          <>
            <div class="check-actions">
              {filter("Sitting", "sitting", sitting, setSitting)}
              {filter("Status", "status", status, setStatus)}
              {filter("Issue", "issue", issue, setIssue)}
              <label>
                <input
                  type="checkbox"
                  checked={help}
                  onChange={(e) => setHelp(e.currentTarget.checked)}
                />{" "}
                Help requested
              </label>
              <button
                type="button"
                onClick={() =>
                  downloadTextFile({
                    filename: "readiness.csv",
                    content: readinessCsv(filtered),
                    contentType: "text/csv;charset=utf-8",
                  })
                }
              >
                Export CSV
              </button>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Sitting</th>
                  <th>Last check</th>
                  <th>Status</th>
                  <th>Next action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">
                      {r.name}
                      <details>
                        <summary>Reference</summary>
                        {r.reference}
                      </details>
                    </th>
                    <td>{r.sitting}</td>
                    <td>
                      {r.checkedAt ? new Date(r.checkedAt).toLocaleString() : "—"}
                      <details>
                        <summary>Configuration</summary>
                        {r.configuration}
                      </details>
                    </td>
                    <td>
                      {r.status}
                      {r.continuation && (
                        <small style={{ display: "block", overflowWrap: "anywhere" }}>
                          Offline · {r.continuation.status}
                          <br />
                          {r.continuation.version}
                          {r.continuation.device && " · " + r.continuation.device}
                          {r.continuation.seen &&
                            " · " + new Date(r.continuation.seen).toLocaleString()}
                        </small>
                      )}
                      {r.toolPreview && (
                        <details>
                          <summary>Tools and supports</summary>
                          <ul>
                            {r.toolPreview.map((label, i) => (
                              <li key={i}>{label}</li>
                            ))}
                          </ul>
                        </details>
                      )}
                      {r.accessReview && <p>{r.accessReview}</p>}
                      {r.help && <strong> · Help requested</strong>}
                    </td>
                    <td>
                      {nextStep(r)}
                      {data.canArrange &&
                        (r.alternative ? (
                          <p>
                            {r.alternative} · {r.arrangedBy} · {r.arrangedAt}
                          </p>
                        ) : (
                          <details>
                            <summary>Record alternative</summary>
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                return void load({
                                  learnerId: r.id,
                                  reason: (
                                    new FormData(e.currentTarget).get("reason") as string
                                  ).trim(),
                                });
                              }}
                            >
                              <label>
                                Reason
                                <input name="reason" required pattern=".*\S.*" maxLength={500} />
                              </label>
                              <button type="submit">Save</button>
                            </form>
                          </details>
                        ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </dialog>
    </>
  );
}
