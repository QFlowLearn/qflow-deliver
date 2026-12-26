import { operations, type WatchRow, type Incident, type Preview } from "@harbor/attempt-protocol";

export const time = (value?: string | null) => (value ? new Date(value).toLocaleTimeString() : "—");

interface Controls {
  room: string;
  scopeName: string;
  disabled: boolean;
  command: (kind: string, body?: Record<string, unknown>) => Promise<void>;
}
export function IncidentPanel({
  selected,
  room,
  scopeName,
  disabled,
  command,
  cases,
  names,
}: Controls & { selected?: WatchRow; cases: Incident[]; names: Map<string, string> }) {
  return (
    <>
      <form
        key={scopeName}
        class="check-actions"
        onSubmit={(e) => {
          e.preventDefault();
          return void command("open", Object.fromEntries(new FormData(e.currentTarget)));
        }}
      >
        <strong>{scopeName}</strong>
        <label>
          Category
          <select name="category">
            {["Connection", "Device", "Room disruption", "Submission", "Other"].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <label>
          Notes <input name="notes" required maxLength={500} />
        </label>
        <button type="submit" disabled={disabled || (!selected && !room)}>
          Open incident
        </button>
      </form>
      {!selected && !room && <p>Select a sitting or student to open an incident.</p>}
      {cases.map((i) => (
        <article key={i.id}>
          <h3>
            {i.category} · {i.learner_id ? names.get(i.learner_id) : i.room}
          </h3>
          <p>
            {time(i.opened)} · Reported by {i.reporter} · Owner {i.owner ?? "unassigned"}{" "}
            {i.acknowledged && " · Acknowledged " + time(i.acknowledged)}
          </p>
          <p class="watch-notes">{i.notes}</p>
          <details>
            <summary>Refer for integrity review</summary>
            <form
              class="check-actions"
              onSubmit={(e) => {
                e.preventDefault();
                return void command("refer", {
                  id: i.id,
                  reason: new FormData(e.currentTarget).get("reason"),
                });
              }}
            >
              <label>
                Reason
                <input name="reason" maxLength={1000} required />
              </label>
              <button type="submit" disabled={disabled}>
                Refer incident
              </button>
            </form>
          </details>
          {i.resolved ? (
            <p>
              Resolved {time(i.resolved)} · {i.resolution}
            </p>
          ) : (
            <form
              class="check-actions"
              onSubmit={(e) => {
                e.preventDefault();
                return void command("resolve", {
                  id: i.id,
                  ...Object.fromEntries(new FormData(e.currentTarget)),
                });
              }}
            >
              {!i.owner && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => void command("acknowledge", { id: i.id })}
                >
                  Acknowledge
                </button>
              )}
              <label>
                Follow-up notes <input name="notes" maxLength={500} />
              </label>
              <label>
                Resolution <input name="resolution" required maxLength={500} />
              </label>
              <button disabled={disabled} type="submit">
                Resolve
              </button>
            </form>
          )}
        </article>
      ))}
    </>
  );
}
export function ActionPanel({
  room,
  learner,
  scopeName,
  action,
  setAction,
  preview,
  setPreview,
  command,
  disabled,
  restricted,
}: Controls & {
  learner: string;
  action: string;
  setAction: (value: string) => void;
  preview?: Preview;
  setPreview: (value: Preview | undefined) => void;
  restricted: boolean;
}) {
  return !preview ? (
    <form
      key={learner || scopeName}
      onSubmit={(e) => {
        e.preventDefault();
        return void command("preview", Object.fromEntries(new FormData(e.currentTarget)));
      }}
    >
      <h3>Target · {scopeName}</h3>
      <div class="check-actions">
        <label>
          Action
          <select name="action" value={action} onChange={(e) => setAction(e.currentTarget.value)}>
            {operations.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
        {action === "Extend" && (
          <label>
            Minutes{" "}
            <input name="minutes" type="number" min="1" max="180" defaultValue="5" required />
          </label>
        )}
        {action === "Transfer" && (
          <>
            <label>
              Replacement workstation code <input name="code" required />
            </label>
            <label>
              <input type="checkbox" name="identityVerified" value="verified" required /> I verified
              this student’s identity under institutional procedure. Only confirmed work transfers.
              The previous device loses access.
            </label>
          </>
        )}
        {action === "Announce" && (
          <label>
            Message <input name="message" maxLength={500} required />
          </label>
        )}
        <label>
          Reason <input name="reason" required maxLength={500} />
        </label>
        <button
          type="submit"
          disabled={disabled || (!learner && (action === "Transfer" || (restricted && !room)))}
        >
          Preview
        </button>
      </div>
    </form>
  ) : (
    <>
      <h3>
        {preview.proposal.action} · {preview.targets.filter((t) => !t.excluded).length} eligible of{" "}
        {preview.targets.length}
      </h3>
      <p>
        {scopeName} · {preview.proposal.reason} {preview.proposal.message}{" "}
        {preview.proposal.minutes > 0 && " · " + preview.proposal.minutes + " minutes"}
      </p>
      <div class="check-actions">
        <button
          type="button"
          disabled={disabled || !preview.targets.some((t) => !t.excluded)}
          onClick={() => void command("apply", { id: preview.id, authorized: true })}
        >
          Authorize {preview.proposal.action.toLowerCase()}
        </button>
        <button type="button" onClick={() => setPreview(undefined)}>
          Cancel
        </button>
      </div>
      <table>
        <thead>
          <tr>
            <th>Student</th>
            <th>Current deadline</th>
            <th>Result if applied now</th>
          </tr>
        </thead>
        <tbody>
          {preview.targets.map((t) => (
            <tr key={t.id}>
              <th>{t.name}</th>
              <td>{time(t.previous)}</td>
              <td>
                {t.excluded
                  ? "Excluded · " + t.excluded
                  : preview.proposal.action === "Pause"
                    ? "Clock paused"
                    : time(t.deadline)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
