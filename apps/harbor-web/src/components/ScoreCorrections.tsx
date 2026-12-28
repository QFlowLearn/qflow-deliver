import { explainDecision, decisionImpact } from "@harbor/attempt-protocol";
import { useId, useEffect, useRef, useState } from "preact/hooks";
import type {
  InstructorAssignmentReportingItemRow,
  ScoreAmendmentAction,
  ScoreAmendmentOptions,
  ScoreAmendmentPreviewResponse,
  ScoreAmendmentRecord,
} from "@harbor/attempt-protocol";
import { useHarborRuntime } from "@/lib/harbor-runtime";
import { loadScoreOptions } from "@/lib/runtime-session";

const actions: Record<ScoreAmendmentAction, string> = {
  "accept-additional-response": "Accept an additional answer",
  "set-correct-response": "Replace the key",
  "award-full-credit": "Give everyone full credit",
  "exclude-from-score": "Exclude from score",
};
export function describeCorrection(
  row: Pick<ScoreAmendmentRecord, "action" | "responseMatchText">,
) {
  return actions[row.action] + (row.responseMatchText ? " · " + row.responseMatchText : "");
}

export function ScoreCorrections({
  assignmentId,
  items,
  onClose,
}: {
  onClose?: () => void;
  assignmentId: string;
  items: InstructorAssignmentReportingItemRow[];
}) {
  const runtime = useHarborRuntime();
  const [itemId, setItemId] = useState("");
  const titleId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      {runtime.instructorAssignmentCapabilities.value?.canScoreResults && items.length > 0 && (
        <button
          type="button"
          ref={trigger}
          class="secondary-action"
          onClick={() => {
            setItemId(items[0].itemId);
            dialog.current?.showModal();
          }}
        >
          Adjust scoring
        </button>
      )}
      <dialog
        class="score-dialog"
        aria-labelledby={titleId}
        ref={dialog}
        onClose={() => {
          setItemId("");
          trigger.current?.focus();
          onClose?.();
        }}
      >
        <header>
          <h2 id={titleId}>Adjust scoring</h2>
          <button type="button" class="secondary-action" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </header>
        {itemId && <CorrectionForm key={itemId} {...{ assignmentId, itemId, items, setItemId }} />}
      </dialog>
    </>
  );
}

function CorrectionForm({
  assignmentId,
  itemId,
  items,
  setItemId,
}: {
  assignmentId: string;
  itemId: string;
  items: InstructorAssignmentReportingItemRow[];
  setItemId: (id: string) => void;
}) {
  const runtime = useHarborRuntime();
  const [data, setData] = useState<ScoreAmendmentOptions | null>(null);
  const [action, setAction] = useState<ScoreAmendmentAction | "reverse" | "">("");
  const [choice, setChoice] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<ScoreAmendmentPreviewResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const history = runtime.scoreAmendments.value.filter((a) => a.itemId === itemId);
  const active = history.find((a) => a.status === "active");
  const prior = active && history.find((a) => a.supersededById === active.id);
  const needsChoice = action === "accept-additional-response" || action === "set-correct-response";
  useEffect(() => {
    loadScoreOptions(assignmentId, itemId).then(setData, (err) => setError(String(err)));
  }, [assignmentId, itemId]);
  const selectedItem = items.find((item) => item.itemId === itemId);
  const restoreLabel = prior ? describeCorrection(prior) : "Original key";
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (preview || message || error) feedback.current?.focus();
  }, [preview, message, error]);
  async function submit() {
    if (!action || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const command = { assignmentId, itemId, reason: reason.trim() };
      if (action === "reverse") {
        if (!active) throw new Error("Select an active correction.");
        if (!preview) {
          setPreview(
            await runtime.previewScoreAmendment({
              ...command,
              action: active.action,
              responseMatchText: active.responseMatchText,
              reverseId: active.id,
            }),
          );
          return;
        }
        await runtime.deactivateScoreAmendment({ ...command, amendmentId: active.id });
      } else {
        const request = { ...command, action, responseMatchText: needsChoice ? choice : null };
        if (!preview) {
          setPreview(await runtime.previewScoreAmendment(request));
          return;
        }
        await runtime.createScoreAmendment(request);
      }
      setMessage(action === "reverse" ? "Correction reversed." : "Correction applied.");
      setPreview(null);
      setReason("");
      setChoice("");
      setAction("");
      setData(await loadScoreOptions(assignmentId, itemId));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit().catch((err) => setError(String(err)));
      }}
    >
      {(message || error || preview) && (
        <div ref={feedback} tabIndex={-1}>
          {message && <strong role="status">{message}</strong>}
          {error && <p role="alert">{error}</p>}
          {preview && <strong>{selectedItem?.itemTitle || itemId}</strong>}
        </div>
      )}
      {!preview && (
        <label>
          Question
          <select value={itemId} disabled={busy} onChange={(e) => setItemId(e.currentTarget.value)}>
            {items.map((item, index) => (
              <option value={item.itemId} key={item.itemId}>
                {items.length > 1 ? index + 1 + ". " : ""}
                {item.itemTitle || item.itemIdentifier || item.itemId}
              </option>
            ))}
          </select>
        </label>
      )}
      {!data && !error && <p role="status">Loading responses…</p>}
      {data && (
        <>
          {!preview && (
            <table>
              <thead>
                <tr>
                  <th>Original choices</th>
                  <th>Count</th>
                </tr>
              </thead>
              <tbody>
                {data.choices.map((c) => (
                  <tr key={c.id}>
                    <td>
                      {c.id} · {c.label}{" "}
                      {c.id === data.originalKey && <strong>(original key)</strong>}
                    </td>
                    <td>{c.count}</td>
                  </tr>
                ))}
                <tr>
                  <td>Omitted</td>
                  <td>{data.omitted}</td>
                </tr>
              </tbody>
            </table>
          )}
          <div>
            Current rule · <strong>{active ? describeCorrection(active) : "Original key"}</strong>
          </div>
          {preview ? (
            <>
              <div>
                Proposed rule ·{" "}
                <strong>{action === "reverse" ? restoreLabel : describeCorrection(preview)}</strong>
                {needsChoice && <div>{data.choices.find((c) => c.id === choice)?.label}</div>}
              </div>
              <div>Reason · {reason}</div>
              <Impact preview={preview} />
            </>
          ) : (
            <fieldset disabled={busy}>
              <label>
                Scoring decision
                <select
                  required
                  value={action}
                  onChange={(e) => {
                    setAction(e.currentTarget.value as typeof action);
                    setChoice("");
                  }}
                >
                  <option value="">Select a decision</option>
                  {Object.entries(actions).map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                  {active && <option value="reverse">Reverse correction</option>}
                </select>
              </label>
              {action === "reverse" && <div>Restore · {restoreLabel}</div>}
              {needsChoice && (
                <label>
                  Answer choice
                  <select
                    value={choice}
                    required
                    onChange={(e) => setChoice(e.currentTarget.value)}
                  >
                    <option value="">Select an answer</option>
                    {data.choices
                      .filter((c) => c.id !== data.originalKey)
                      .map((c) => (
                        <option value={c.id} key={c.id}>
                          {c.id} · {c.label}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <label>
                Reason
                <textarea
                  required
                  rows={2}
                  value={reason}
                  onInput={(e) => setReason(e.currentTarget.value)}
                />
              </label>
            </fieldset>
          )}
          <footer>
            {preview && (
              <button
                type="button"
                class="secondary-action"
                disabled={busy}
                onClick={() => setPreview(null)}
              >
                Edit decision
              </button>
            )}
            <button
              type="submit"
              class="primary-action"
              disabled={busy || !action || !reason.trim() || (needsChoice && !choice)}
            >
              {busy
                ? "Working…"
                : !preview
                  ? "Preview changes"
                  : action === "reverse"
                    ? "Confirm reversal"
                    : "Apply correction"}
            </button>
          </footer>
          <small>Version {data.versionId}</small>
          <small>
            Assignment grade returns ·{" "}
            {data.gradeReturns.map((g) => g.count + " " + g.status).join(", ") ||
              "No LMS deliveries"}
          </small>
        </>
      )}
      {history.length > 0 && (
        <details>
          <summary>Correction history ({history.length})</summary>
          {history.map((row) => (
            <p key={row.id}>
              <strong>
                {describeCorrection(row)} · {row.status}
              </strong>
              <br />
              {row.createdBy.displayName || row.createdBy.actorId} ·{" "}
              {new Date(row.createdAt).toLocaleString()}
              <br />
              {row.reason}
              {row.deactivatedAt && (
                <>
                  <br />
                  Reversed by {row.deactivatedBy?.displayName || row.deactivatedBy?.actorId} ·{" "}
                  {new Date(row.deactivatedAt).toLocaleString()} · {row.deactivatedReason}
                </>
              )}
            </p>
          ))}
        </details>
      )}
    </form>
  );
}

function Impact({ preview }: { preview: ScoreAmendmentPreviewResponse }) {
  const rows = preview.attempts.map((a) => {
    const before = Number(a.currentTotalScore) / Number(a.currentMaxScore);
    const after = Number(a.amendedTotalScore) / Number(a.amendedMaxScore);
    return { ...a, before, after };
  });
  const up = rows.filter((r) => r.after > r.before).length,
    down = rows.filter((r) => r.after < r.before).length;
  const mean = (key: "before" | "after") =>
    ((rows.reduce((sum, r) => sum + r[key], 0) * 100) / rows.length).toFixed(2) + "%";
  const possible = (key: "currentMaxScore" | "amendedMaxScore") =>
    [...new Set(rows.map((row) => row[key]))].join(", ");
  return (
    <section class="score-impact" aria-label="Score preview">
      <div role="status">
        <strong>
          {up} increased · {down} decreased · {rows.length - up - down} unchanged
        </strong>
        <div>
          Mean {mean("before")} → {mean("after")} · Possible points {possible("currentMaxScore")} →{" "}
          {possible("amendedMaxScore")}
        </div>
      </div>
      {rows.some((a) => a.decision) && (
        <p>{decisionImpact(rows.flatMap((a) => (a.decision ? [a.decision] : [])))}</p>
      )}
      {preview.teamImpact && (
        <details open>
          <summary>Team grades</summary>
          {preview.teamImpact.teams.map((g) => (
            <p key={g.team}>
              {g.team} · {g.before} → {g.after}
            </p>
          ))}
          {!!preview.teamImpact.combined.length && (
            <details>
              <summary>Combined grades</summary>
              {preview.teamImpact.combined.map((row, index) => (
                <p key={index}>
                  {row.name} · {row.before ?? "—"} → {row.after ?? "—"}
                </p>
              ))}
            </details>
          )}
          {!!preview.teamImpact.conflicts.length && (
            <p role="alert">
              Earlier feedback affected retries for {preview.teamImpact.conflicts.join(", ")}.
              Review the replay before releasing grades.
            </p>
          )}
        </details>
      )}
      {down > 0 && (
        <strong role="alert">
          This will lower {down} {down === 1 ? "score" : "scores"}.
        </strong>
      )}
      <div>
        All {rows.length} scored attempts containing this question, including retakes.{" "}
        {preview.totalScoredAttemptCount - rows.length} excluded. The rule also applies to future
        submissions.
      </div>
      <details>
        <summary>Individual changes</summary>
        <table>
          <thead>
            <tr>
              <th>Learner / attempt</th>
              <th>Before</th>
              <th>After</th>
              <th>Change (percentage points)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.attemptId}>
                <td>
                  {a.learnerName}
                  <br />
                  <small>{a.attemptId}</small>
                </td>
                <td>
                  {a.currentTotalScore}/{a.currentMaxScore}
                  {a.decision && <p>{explainDecision(a.decision.before)}</p>}
                </td>
                <td>
                  {a.amendedTotalScore}/{a.amendedMaxScore}
                  {a.decision && <p>{explainDecision(a.decision.after)}</p>}
                  {a.decision?.followUp && <strong>{a.decision.followUp}</strong>}
                </td>
                <td>{((a.after - a.before) * 100).toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
