import { assessmentInstructionsForItem } from "@harbor/content-model";
import { AssessmentInstructions } from "./AssessmentInstructions";
import { useState, useEffect } from "preact/hooks";
import { teamActivity } from "@/lib/runtime-session";
import type { TeamView } from "@harbor/attempt-protocol";
import "../team-readiness.css";

export function TeamDiscussion({ id }: { id: string }) {
  const [view, set] = useState<TeamView | null>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const [index, select] = useState(0),
    [choice, pick] = useState(""),
    [finish, confirm] = useState(false);
  async function load(action?: object) {
    wait(true);
    fail("");
    try {
      set(await teamActivity(id, action));
      pick("");
      confirm(false);
    } catch (e) {
      fail(e instanceof Error ? e.message : "Unable to load team answers.");
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    teamActivity(id)
      .then(set)
      .catch((e: Error) => fail(e.message));
  }, [id]);
  const q = view?.questions[index],
    g = view?.grade;
  const blocks =
    view && q
      ? assessmentInstructionsForItem(
          view.instructions,
          q.id,
          view.questions.map((question) => question.id),
        )
      : [];
  return (
    <section class="team-readiness" aria-label="Team discussion">
      <div class="team-line">
        <h2>{view?.team ?? "Team discussion"}</h2>
        <button type="button" class="secondary-action" disabled={busy} onClick={() => void load()}>
          Refresh
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {view === null && <p role="status">Waiting for your instructor to open discussion.</p>}
      {view && q && (
        <>
          <p role="status">
            {view.submitted
              ? "Team submitted"
              : view.recorder
                ? "You are recording answers"
                : "Following the team recorder"}{" "}
            · Question {index + 1} of {view.questions.length}
          </p>
          {g && (
            <p>
              Individual {g.privateScore} / {g.privateMax} · Team {g.shared} / {g.sharedMax}
              {g.combined !== null ? " · Combined " + g.combined + "%" : ""}
            </p>
          )}
          <AssessmentInstructions blocks={blocks} position="before" />
          <fieldset disabled={busy || !view.recorder || q.closed}>
            <legend>{q.prompt}</legend>
            {q.images.map((image, i) => (
              <img key={i} src={image.url} alt={image.alt} />
            ))}
            {q.choices.map((c) => (
              <label key={c.id}>
                <input
                  type="radio"
                  name="team-choice"
                  value={c.id}
                  checked={choice === c.id}
                  disabled={q.tries.includes(c.id)}
                  onChange={() => pick(c.id)}
                />{" "}
                {c.label}
                {q.tries.includes(c.id) && " · Try " + (q.tries.indexOf(c.id) + 1)}
              </label>
            ))}
          </fieldset>
          <AssessmentInstructions blocks={blocks} position="after" />
          <p aria-live="polite">
            {q.correct === true
              ? "Correct"
              : q.closed
                ? "Closed"
                : (q.correct === false ? "Try again · " : "") +
                  q.remaining +
                  " tries left" +
                  (q.next === null ? "" : " · " + q.next + " points available")}
          </p>
          <div class="team-line">
            <button
              type="button"
              class="secondary-action"
              disabled={busy || index === 0}
              onClick={() => {
                select(index - 1);
                pick("");
              }}
            >
              Previous
            </button>
            {view.recorder && !q.closed && (
              <button
                type="button"
                class="primary-action"
                disabled={busy || !choice}
                onClick={() => void load({ action: "try", confirmed: true, item: q.id, choice })}
              >
                Confirm try {q.tries.length + 1}
              </button>
            )}
            <button
              type="button"
              class="secondary-action"
              disabled={busy || index === view.questions.length - 1}
              onClick={() => {
                select(index + 1);
                pick("");
              }}
            >
              Next
            </button>
          </div>
          {view.recorder && !view.submitted && (
            <div class="team-line">
              {finish ? (
                <>
                  <p>
                    {view.questions.filter((q) => !q.closed).length} unfinished. Remaining tries
                    will be lost.
                  </p>
                  <button type="button" class="secondary-action" onClick={() => confirm(false)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    class="primary-action"
                    disabled={busy}
                    onClick={() => void load({ action: "submit", confirmed: true })}
                  >
                    Confirm submission
                  </button>
                </>
              ) : (
                <button type="button" class="secondary-action" onClick={() => confirm(true)}>
                  Submit team answers
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
