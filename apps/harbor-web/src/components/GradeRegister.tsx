import type { CampusGrade } from "@harbor/attempt-protocol";
import { useState } from "preact/hooks";

export function GradeRegister({
  rows,
  review,
}: {
  rows: CampusGrade[];
  review: (action: Record<string, unknown>) => void;
}) {
  const [query, search] = useState("");
  const [stage, filter] = useState("");
  const [selected, select] = useState<string[]>([]);
  const matching = rows.filter(
    (r) => (!stage || stage === r.stage) && r.name.toLowerCase().includes(query.toLowerCase()),
  );
  const chosen = matching.filter((r) => selected.includes(r.learner));
  const learners = chosen.map((r) => r.learner);
  const ready = matching.filter((r) => r.eligible);
  const selectable = chosen.length > 0 && chosen.length <= 25;
  return (
    <section class="campus-preview">
      <div class="campus-title">
        <h2>Grade return</h2>
        <strong>
          {rows.filter((r) => r.stage === "Returned").length} returned ·{" "}
          {rows.filter((r) => r.stage === "Rejected").length} rejected
        </strong>
      </div>
      <div class="campus-fields">
        <label class="field">
          Student
          <input
            type="search"
            value={query}
            onInput={(e) => {
              search(e.currentTarget.value);
              select([]);
            }}
          />
        </label>
        <label class="field">
          Status
          <select
            value={stage}
            onChange={(e) => {
              filter(e.currentTarget.value);
              select([]);
            }}
          >
            <option value="">All ({rows.length})</option>
            {[...new Set(rows.map((r) => r.stage))].sort().map((s) => (
              <option key={s} value={s}>
                {s} ({rows.filter((r) => r.stage === s).length})
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          class="secondary-action"
          disabled={!ready.length}
          onClick={() => select(ready.slice(0, 25).map((r) => r.learner))}
        >
          Select {Math.min(25, ready.length)} eligible
        </button>
      </div>
      <div class="campus-grades">
        <table aria-label="Grade reconciliation">
          <thead>
            <tr>
              <th>Student</th>
              <th>Grade</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {matching.map((r) => (
              <tr key={r.learner}>
                <td>
                  <label>
                    <input
                      type="checkbox"
                      checked={selected.includes(r.learner)}
                      onChange={(e) =>
                        select(
                          e.currentTarget.checked
                            ? [...selected, r.learner]
                            : selected.filter((x) => x !== r.learner),
                        )
                      }
                    />{" "}
                    {r.name}
                  </label>
                  {r.extra > 0 && <p>+{r.extra / 60} min</p>}
                  <details>
                    <summary>Details</summary>
                    <p>{r.learner}</p>
                    <p>
                      {r.assigned ? "Assigned" : "Unassigned"} ·{" "}
                      {r.enrolled ? "Enrolled" : "Outside roster"}
                    </p>
                    <p>{r.attempt ?? "No attempt"}</p>
                    <p>{r.column ?? "No grade column"}</p>
                  </details>
                </td>
                <td>
                  {r.score === null || r.maximum === null ? "—" : r.score + " / " + r.maximum}
                  {r.accepted && (
                    <p>
                      Accepted {r.previous} / {r.previousMax} ·{" "}
                      {new Date(r.accepted).toLocaleString()}
                    </p>
                  )}
                </td>
                <td>
                  <strong>{r.stage}</strong>
                  <p>{r.reason}</p>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!matching.length && <p>No matching students</p>}
      <div class="card-actions">
        <button
          type="button"
          class="primary-action"
          disabled={!selectable || chosen.some((r) => !r.eligible)}
          onClick={() => review({ operation: "send", learners })}
        >
          Preview grade return ({chosen.length})
        </button>
        <button
          type="button"
          class="secondary-action"
          disabled={!chosen.length}
          onClick={() => select([])}
        >
          Clear selection
        </button>
      </div>
      {chosen.length > 25 && <p role="alert">Select up to 25 students per return.</p>}
      <details>
        <summary>Hold or excuse selected students</summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            review({
              operation: "decision",
              learners,
              ...Object.fromEntries(new FormData(e.currentTarget)),
            });
          }}
        >
          <fieldset>
            <div class="campus-fields">
              <label class="field">
                Decision
                <select name="decision">
                  <option>Held</option>
                  <option>Excused</option>
                  <option>Clear</option>
                </select>
              </label>
              <label class="field">
                Reason
                <input required maxLength={300} name="reason" />
              </label>
              <button type="submit" class="secondary-action" disabled={!selectable}>
                Preview decision
              </button>
            </div>
          </fieldset>
        </form>
      </details>
    </section>
  );
}
