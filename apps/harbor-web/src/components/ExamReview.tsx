import { FollowUp } from "./FollowUp";
import { PerformanceReportButton } from "./PerformanceReport";
import { useEffect, useRef, useState } from "preact/hooks";
import {
  NEXT_USE_ACTIONS,
  type ExamReview,
  type ExamReviewCommand,
  type ExamReviewEvent,
  type ExamReviewItem,
  type ExamReviewReason,
  type ExamItemStatistics,
} from "@harbor/attempt-protocol";
import { useHarborRuntime } from "@/lib/harbor-runtime";
import { requestExamReview } from "@/lib/runtime-session";
import { ScoreCorrections, describeCorrection } from "./ScoreCorrections";

const reasons: Record<ExamReviewReason, string> = {
  difficulty: "Low correct rate",
  correlation: "Low correlation",
  manual: "Manual flag",
  adjustment: "Scoring change",
};
const states = { open: "Open", reviewed: "Reviewed", unflagged: "Unflagged" };
const nextActions = {
  retain: "Retain",
  reteach: "Revisit in class",
  revise: "Revise before reuse",
  retire: "Retire",
};
type Save = (command: ExamReviewCommand) => void;
function title(item: ExamReviewItem) {
  return item.analysis.itemTitle || item.analysis.itemIdentifier || item.analysis.itemId;
}
function attribution(event: ExamReviewEvent) {
  return (
    (event.actor.displayName || event.actor.actorId) +
    " · " +
    new Date(event.createdAt).toLocaleString()
  );
}

export function ExamReviewButton({ assignmentId }: { assignmentId: string }) {
  const runtime = useHarborRuntime();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [opened, setOpened] = useState(false);
  return (
    <>
      {runtime.instructorAssignmentCapabilities.value?.canScoreResults && (
        <button
          class="primary-action"
          type="button"
          ref={trigger}
          onClick={() => {
            setOpened(true);
            dialog.current?.showModal();
          }}
        >
          Review exam
        </button>
      )}
      <dialog
        class="exam-review"
        ref={dialog}
        aria-label="Exam review"
        onClose={() => {
          setOpened(false);
          trigger.current?.focus();
        }}
      >
        <header>
          <h2>{runtime.selectedInstructorAssignmentTitle.value}</h2>
          <button class="secondary-action" type="button" onClick={() => dialog.current?.close()}>
            Close review
          </button>
        </header>
        {opened && <ReviewWorkspace assignmentId={assignmentId} />}
      </dialog>
    </>
  );
}

function ReviewWorkspace({ assignmentId }: { assignmentId: string }) {
  const [review, setReview] = useState<ExamReview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [reason, setReason] = useState("");
  const [state, setState] = useState("");
  const [selected, setSelected] = useState("");
  useEffect(() => {
    requestExamReview(assignmentId).then(setReview, (e) => setError(String(e)));
  }, [assignmentId]);
  const [reader, setReader] = useState("");
  function update(command?: Parameters<typeof requestExamReview>[1]) {
    setBusy(true);
    setStatus("");
    setError("");
    requestExamReview(assignmentId, command).then(
      (result) => {
        setReview(result);
        if (command)
          setStatus(
            {
              flag: "Flag recorded",
              decision: "Decision recorded",
              criteria: "Criteria updated",
              finish: "Review completed",
              "share-author": "Author access updated",
            }[command.type],
          );
        setBusy(false);
      },
      (err) => {
        setError(String(err));
        setBusy(false);
      },
    );
  }
  if (!review) return error ? <p role="alert">{error}</p> : <p role="status">Loading exam…</p>;
  const open = review.items.filter((i) => i.state === "open").length;
  const filtered = review.items.filter(
    (i) => (!reason || i.reasons.some((r) => r === reason)) && (!state || i.state === state),
  );
  const item =
    filtered.find((i) => i.analysis.itemId === selected) ??
    filtered.find((i) => i.state === "open") ??
    filtered[0];
  const activity = review.history.filter((event) => !("itemId" in event.command));
  return (
    <>
      <section class="exam-summary">
        <div>
          <b>
            {review.attemptCount} scored {review.attemptCount === 1 ? "attempt" : "attempts"}
          </b>{" "}
          including retakes · {review.revisionCount} item score revisions
          <small>Version {review.versionId}</small>
        </div>
        <div>
          <FollowUp assignmentId={assignmentId} />{" "}
          <PerformanceReportButton assignmentId={assignmentId} />
          <strong>{open} open</strong>
          {review.completed ? (
            <span>Completed · {attribution(review.completed)}</span>
          ) : (
            <button
              class="primary-action"
              type="button"
              disabled={busy || !!open || !review.items.length}
              onClick={() => update({ type: "finish" })}
            >
              Finish review
            </button>
          )}
        </div>
      </section>
      {review.authorReaders && (
        <details class="exam-criteria">
          <summary>Share results with Author ({review.authorReaders.length})</summary>
          <p>
            Share aggregate results and next-use decisions for this assignment. Private review notes
            and learner responses stay in Deliver.
          </p>
          <label>
            Faculty account ID from Author{" "}
            <input value={reader} onInput={(e) => setReader(e.currentTarget.value)} />
          </label>
          <button
            type="button"
            disabled={busy || !reader.trim()}
            onClick={() => update({ type: "share-author", reader: reader.trim(), grant: true })}
          >
            Grant access
          </button>
          {review.authorReaders.map((id) => (
            <p key={id}>
              {id}{" "}
              <button
                type="button"
                disabled={busy}
                onClick={() => update({ type: "share-author", reader: id, grant: false })}
              >
                Revoke access
              </button>
            </p>
          ))}
        </details>
      )}
      <details class="exam-criteria">
        <summary>
          Review criteria ·{" "}
          {review.criteria.maxCorrectPercent === null
            ? "Difficulty off"
            : "Correct ≤ " + review.criteria.maxCorrectPercent + "%"}{" "}
          ·{" "}
          {review.criteria.belowCorrelation === null
            ? "Correlation off"
            : "Correlation < " + review.criteria.belowCorrelation}
        </summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const values = new FormData(e.currentTarget);
            const number = (key: string) =>
              values.get(key) === "" ? null : Number(values.get(key));
            update({
              type: "criteria",
              criteria: {
                maxCorrectPercent: number("correct"),
                belowCorrelation: number("correlation"),
              },
            });
          }}
        >
          <label>
            Correct at or below (%)
            <input
              type="number"
              name="correct"
              min={0}
              max={100}
              step="any"
              defaultValue={review.criteria.maxCorrectPercent ?? ""}
            />
          </label>
          <label>
            Correlation below
            <input
              type="number"
              name="correlation"
              min={-1}
              max={1}
              step="any"
              defaultValue={review.criteria.belowCorrelation ?? ""}
            />
          </label>
          <button type="submit" class="secondary-action" disabled={busy}>
            Save criteria
          </button>
        </form>
        <p>
          Blank disables a criterion. Flags use unrounded original scores. Corrected point-biserial
          compares binary credit with remaining points on the same form. Scored omissions count at
          assigned credit. Incomplete attempts are excluded from correlation.
        </p>
      </details>
      {error && <p role="alert">{error}</p>}
      <div role="status">{status}</div>
      <div class="exam-layout">
        <section class="exam-index" aria-label="Questions">
          <div class="exam-filters">
            <label>
              State
              <select value={state} onChange={(e) => setState(e.currentTarget.value)}>
                <option value="">All states</option>
                {Object.entries(states).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label} ({review.items.filter((i) => i.state === id).length})
                  </option>
                ))}
              </select>
            </label>
            <label>
              Reason
              <select value={reason} onChange={(e) => setReason(e.currentTarget.value)}>
                <option value="">All reasons</option>
                {Object.entries(reasons).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label} ({review.items.filter((i) => i.reasons.some((r) => r === id)).length})
                  </option>
                ))}
              </select>
            </label>
          </div>
          <strong aria-live="polite">
            {filtered.length} of {review.items.length} questions
          </strong>
          <div class="exam-list">
            {filtered.map((i) => (
              <button
                key={i.analysis.itemId}
                type="button"
                aria-pressed={i === item}
                onClick={() => setSelected(i.analysis.itemId)}
              >
                <b>
                  {review.items.indexOf(i) + 1}. {title(i)}
                </b>
                <span>{states[i.state]}</span>
                {i.reasons.length > 0 && (
                  <small>{i.reasons.map((r) => reasons[r]).join(" · ")}</small>
                )}
              </button>
            ))}
          </div>
        </section>
        {item ? (
          <ReviewDetail
            key={item.analysis.itemId}
            assignmentId={assignmentId}
            item={item}
            busy={busy}
            save={update}
            refresh={() => update()}
          />
        ) : (
          <p>
            {review.items.length
              ? "No questions match these filters."
              : "No scored questions available."}
          </p>
        )}
      </div>
      {activity.length > 0 && (
        <details>
          <summary>Exam activity</summary>
          {activity.map((event) => (
            <p key={event.id}>
              {event.command.type === "criteria"
                ? `Criteria updated · Correct ≤ ${event.command.criteria.maxCorrectPercent ?? "off"} · Correlation < ${event.command.criteria.belowCorrelation ?? "off"}`
                : "Review finished"}{" "}
              · {attribution(event)}
            </p>
          ))}
        </details>
      )}
    </>
  );
}

function StatsRow({ label, stats }: { label: string; stats: ExamItemStatistics }) {
  return (
    <tr>
      <th>{label}</th>
      <td>
        {stats.scored ? `${stats.fullCredit} / ${stats.scored}` : "—"}
        {stats.correctFraction !== null && (
          <small>{(stats.correctFraction * 100).toFixed(1)}%</small>
        )}
      </td>
      <td>
        {stats.pointBiserial === null
          ? stats.unavailable
          : Number(stats.pointBiserial.toPrecision(5))}
      </td>
      <td>{stats.sampleSize}</td>
    </tr>
  );
}

function ReviewDetail({
  assignmentId,
  item,
  busy,
  save,
  refresh,
}: {
  assignmentId: string;
  item: ExamReviewItem;
  busy: boolean;
  save: Save;
  refresh: () => void;
}) {
  const { analysis, activeCorrection } = item;
  const last = item.history.at(-1);
  const changed = !!activeCorrection || item.revisionCount > 0;
  return (
    <article class="exam-detail">
      <header>
        <h3>{title(item)}</h3>
        <ScoreCorrections assignmentId={assignmentId} items={[analysis]} onClose={refresh} />
      </header>
      <table>
        <thead>
          <tr>
            <th>Scoring</th>
            <th>Full credit</th>
            <th>Corrected point-biserial</th>
            <th>n</th>
          </tr>
        </thead>
        <tbody>
          <StatsRow label="Original" stats={analysis.original} />
          <StatsRow label="Current" stats={analysis.current} />
        </tbody>
      </table>
      <small>
        Current upper/lower discrimination · {analysis.discriminationIndex ?? "Unavailable"} ·{" "}
        {item.revisionCount} score revisions
      </small>
      {activeCorrection && (
        <p>
          Active correction · {describeCorrection(activeCorrection)} · {activeCorrection.reason}
        </p>
      )}
      <details open>
        <summary>Response distribution</summary>
        <table>
          <thead>
            <tr>
              <th>Response</th>
              <th>Count</th>
              <th>Current full credit</th>
            </tr>
          </thead>
          <tbody>
            {analysis.responseDistribution.map((r) => (
              <tr key={r.responseSummary}>
                <td>{r.responseSummary}</td>
                <td>{r.responseCount}</td>
                <td>{r.fullCreditCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      {item.history.length > 0 && (
        <section>
          <h4>Review history</h4>
          {item.history.map((event) => {
            const command = event.command;
            return (
              <div class="exam-entry" key={event.id}>
                {command.type === "flag" && (
                  <>
                    <b>Manual flag</b> · {command.summary}
                  </>
                )}
                {command.type === "decision" && (
                  <>
                    <b>
                      {event.amendmentId ? "Correction reviewed" : "Scoring retained"} ·{" "}
                      {nextActions[command.nextUse]}
                    </b>{" "}
                    · {command.rationale}
                  </>
                )}
                <small>
                  {attribution(event)} · {event.revisionCount} score revisions{" "}
                  {event.amendmentId && " · " + event.amendmentId}
                </small>
              </div>
            );
          })}
        </section>
      )}
      <details key={"flag-" + last?.id}>
        <summary>Add manual flag</summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save({
              type: "flag",
              itemId: analysis.itemId,
              summary: e.currentTarget.querySelector("textarea")?.value ?? "",
            });
          }}
        >
          <label>
            Challenge summary
            <textarea required name="summary" maxLength={2000} />
          </label>
          <button type="submit" class="secondary-action" disabled={busy}>
            Save flag
          </button>
        </form>
      </details>
      <form
        key={"decision-" + last?.id}
        onSubmit={(e) => {
          e.preventDefault();
          const values = new FormData(e.currentTarget);
          const nextUse = NEXT_USE_ACTIONS.find((a) => a === values.get("nextUse"));
          if (nextUse)
            save({
              type: "decision",
              itemId: analysis.itemId,
              rationale: e.currentTarget.querySelector("textarea")?.value ?? "",
              nextUse,
            });
        }}
      >
        <label>
          Faculty rationale
          <textarea name="rationale" required maxLength={2000} />
        </label>
        <div class="exam-decision">
          <label>
            Next use
            <select required name="nextUse">
              <option value="">Choose action</option>
              {NEXT_USE_ACTIONS.map((action) => (
                <option key={action} value={action}>
                  {nextActions[action]}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" class="primary-action" disabled={busy}>
            {changed ? "Record scoring decision" : "Keep scoring"}
          </button>
        </div>
      </form>
    </article>
  );
}
