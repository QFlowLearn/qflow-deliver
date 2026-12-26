import { useEffect, useState, useRef } from "preact/hooks";
import {
  accessDimensions,
  accessResults,
  accessStatement,
  type AccessMatrix,
  type AccessScenario,
} from "@harbor/attempt-protocol";
import { qualificationRequest } from "@/lib/runtime-session";
import { downloadBlobFile } from "@/lib/harbor-runtime/downloads";
import "./accreditation.css";

export function Accessibility() {
  const [data, set] = useState<AccessMatrix>(),
    [selected, select] = useState(""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  useEffect(() => {
    qualificationRequest({ operation: "view" })
      .then(set)
      .catch((e) => fail(String(e)));
  }, []);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (selected) heading.current?.focus();
  }, [selected]);
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const old = data?.rows.find((r) => r.scenario === selected);
  async function save(form: HTMLFormElement, operation: string) {
    wait(true);
    fail("");
    try {
      set(
        await qualificationRequest({
          operation,
          scenario: old?.scenario,
          ...Object.fromEntries(new FormData(form)),
        }),
      );
      select("");
      form.reset();
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    } finally {
      wait(false);
    }
  }
  const input = (k: string, label: string, value = "", type = "text") => (
    <label key={k}>
      {label}
      <input type={type} name={k} required defaultValue={value} />
    </label>
  );
  const keys = Object.entries(accessDimensions);
  return (
    <section class="register">
      <div class="campus-title">
        <h2>Accessibility reviews</h2>
        <div class="card-actions">
          <button
            disabled={!data || busy}
            type="button"
            class="secondary-action"
            onClick={() => select("new")}
          >
            New configuration
          </button>
          {data?.rows.length ? (
            <button
              class="secondary-action"
              type="button"
              onClick={() =>
                downloadBlobFile({
                  filename: "accessibility-scope.json",
                  blob: new Blob([JSON.stringify(accessStatement(data), null, 2)], {
                    type: "application/json",
                  }),
                })
              }
            >
              Export scope
            </button>
          ) : null}
        </div>
      </div>
      {data && (
        <fieldset disabled={busy}>
          {data.rows.length > 0 && (
            <>
              <div class="register-grid">
                <table>
                  <thead>
                    <tr>
                      <th>Task</th>
                      <th>Environment</th>
                      <th>Access</th>
                      <th>Result</th>
                      <th>Owner</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((r) => (
                      <tr key={r.scenario}>
                        <th scope="row">
                          <button
                            type="button"
                            aria-pressed={selected === r.scenario}
                            onClick={() => select(r.scenario)}
                          >
                            {r.task}
                          </button>
                          <small>{r.interaction}</small>
                        </th>
                        <td>
                          {r.os} · {r.browser}
                          <small>{r.security}</small>
                        </td>
                        <td>
                          {r.technology}
                          <small>{r.accommodation}</small>
                        </td>
                        <td>
                          {r.changed.length ? "Retest required" : r.status}
                          <small>{r.limitation}</small>
                        </td>
                        <td>
                          {r.owner}
                          <small>{r.date}</small>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <details>
                <summary>Dependency versions</summary>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    save(e.currentTarget, "dependency").catch((e) => fail(String(e)));
                  }}
                >
                  <p>
                    {Object.entries(data.versions)
                      .map(([k, v]) => k + "=" + v)
                      .join(", ")}
                  </p>
                  {input("dependencies", "Changed dependency (name=version)")}
                  <button class="secondary-action" type="submit">
                    Flag affected reviews
                  </button>
                </form>
              </details>
            </>
          )}
          {!data.rows.length && !selected && <p>No configurations reviewed.</p>}
          {selected && (
            <section key={selected}>
              <h3 ref={heading} tabIndex={-1}>
                {old ? old.task : "New configuration"}
              </h3>
              {old && (
                <>
                  {old.changed.length > 0 && (
                    <p role="status">Retest after changes to {old.changed.join(", ")}.</p>
                  )}
                  {data.history
                    .filter((h) => h.scenario === selected)
                    .reverse()
                    .map((h) => (
                      <article key={h.id}>
                        <strong>
                          {h.date} · {h.status} · {h.build}
                        </strong>
                        <p>
                          {h.limitation} {h.remediation}
                        </p>
                        <p>{h.dependencies.join(", ")}</p>
                        <small>
                          {h.owner} ·{" "}
                          {h.independent
                            ? "Independent evaluation"
                            : h.status === "Untested"
                              ? "Planned"
                              : "Internal evaluation"}{" "}
                          {h.evidence}
                        </small>
                      </article>
                    ))}
                </>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  save(e.currentTarget, "review").catch((e) => fail(String(e)));
                }}
              >
                <div class="campus-fields">
                  {!old && keys.map(([k, label]) => input(k as keyof AccessScenario, label))}
                  {input("owner", "Evidence owner", old?.owner)}
                  {input("build", "Build")}
                  {input("date", "Review date", today, "date")}
                  {input(
                    "dependencies",
                    "Dependencies (name=version, …)",
                    old?.dependencies
                      .map((d) => d.split("=")[0])
                      .map((k) => k + "=" + data.versions[k])
                      .join(", "),
                  )}
                  <label>
                    Result
                    <select name="status">
                      {accessResults.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Private evidence reference
                    <input name="evidence" />
                  </label>
                  <label>
                    Known limitation
                    <textarea name="limitation" maxLength={500} />
                  </label>
                  <label>
                    Fix or alternative
                    <textarea name="remediation" maxLength={500} />
                  </label>
                </div>
                <label class="register-check">
                  <input type="checkbox" name="manual" value="yes" />A person exercised this task on
                  this configuration
                </label>
                <label class="register-check">
                  <input type="checkbox" name="independent" value="yes" />
                  Independent evaluator
                </label>
                <div class="card-actions">
                  <button type="submit" class="primary-action">
                    {old ? "Record retest" : "Save review"}
                  </button>
                  <button
                    type="button"
                    class="secondary-action"
                    onClick={() => {
                      select("");
                      fail("");
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </section>
          )}
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
