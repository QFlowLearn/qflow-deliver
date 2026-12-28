import { StudentChecklist } from "./StudentChecklist";
import { explainDecision } from "@harbor/attempt-protocol";
import { useEffect, useState } from "preact/hooks";
import type { AssignmentHistoryAttemptSummary as Attempt } from "@harbor/attempt-protocol";
import type { AnswerFeedbackResponse } from "@harbor/content-model";
import type { HarborPage } from "@/App";
import { resolveRendererColorTheme } from "@harbor/renderer-adapter";
import { useHarborRuntime } from "@/lib/harbor-runtime";
import { loadAnswerFeedback } from "@/lib/runtime-session";
import { renderSafeContentNode } from "./SafeContentNode";
import StagedAssessmentSummary from "./StagedAssessmentSummary";
import "./student-results.css";

type Navigation = { navigateTo: (page: HarborPage) => void };
function ResultsHeader({ navigateTo }: Navigation) {
  const { assessmentHistory, sessionTitle, bootstrappedSession } = useHarborRuntime();
  return (
    <header class="assessment-topbar">
      <div class="assessment-topbar__main">
        <div class="assessment-brand">
          <strong class="qflow-wordmark">
            <span>QFlow</span>
            <span>Learn</span>
          </strong>
          <span>{assessmentHistory.value?.assessment.title ?? sessionTitle.value}</span>
        </div>
        <nav class="assessment-topbar__actions" aria-label="Student">
          <button
            type="button"
            class="text-action session-utility-action"
            data-testid="session-home-button"
            onClick={() => navigateTo("home")}
          >
            Home
          </button>
          {bootstrappedSession.value && (
            <button
              type="button"
              class="text-action session-utility-action"
              data-testid="nav-link-details"
              onClick={() => navigateTo("details")}
            >
              Timing &amp; rules
            </button>
          )}
        </nav>
      </div>
    </header>
  );
}

function Tick() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" />
      <path d="m7.5 12 3 3 6-6" />
    </svg>
  );
}

function submitted(attempt: Attempt) {
  return new Date(attempt.submittedAt).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function Score({ attempt, latest = false }: { attempt?: Attempt | null; latest?: boolean }) {
  const failed = attempt?.resultStatus === "failed" || attempt?.finalization?.status === "failed";
  const pending = !attempt || attempt.finalization?.status === "pending";
  const label = failed
    ? "Score unavailable"
    : pending
      ? "Processing"
      : attempt.resultStatus === "pending"
        ? "Awaiting review"
        : attempt.totalScore == null
          ? "Submitted"
          : null;
  return (
    <div class="student-score" role="status" aria-live="polite" aria-atomic="true">
      <strong
        data-testid={latest ? "latest-submitted-score" : undefined}
        class={label ? "score-status" : "score-value"}
      >
        {label ?? (
          <>
            {attempt?.totalScore}
            {attempt?.maxScore != null && attempt.maxScore > 0 && (
              <span> / {attempt.maxScore}</span>
            )}
          </>
        )}
      </strong>
      {attempt?.releases?.map(({ decision, at, report }, i) => (
        <p key={report}>
          <b>{i ? "Previous decision" : "Released decision"}</b> ·{" "}
          {new Date(at).toLocaleDateString()} · {report}
          <br />
          {explainDecision(decision)}
          {!i && decision.state === "Below" && " Contact your instructor to discuss the next step."}
        </p>
      ))}
      {failed && (
        <p>Your submission is saved. Contact your instructor if your score remains unavailable.</p>
      )}
      {pending && !failed && <p>Your score will appear here automatically.</p>}
      {label === "Awaiting review" && <p>Your instructor needs to grade some answers.</p>}
    </div>
  );
}

function HistoryError() {
  const { historyErrorMessage, refreshAssessmentHistory } = useHarborRuntime();
  return historyErrorMessage.value ? (
    <div class="review-error" role="alert">
      We couldn’t load your results.{" "}
      <button type="button" class="text-action" onClick={() => void refreshAssessmentHistory()}>
        Try again
      </button>
    </div>
  ) : null;
}

export function Completion(props: Navigation) {
  const { latestSubmittedAttempt, submissionState, bootstrappedSession, historyErrorMessage } =
    useHarborRuntime();
  const attempt =
    latestSubmittedAttempt.value?.attemptId === bootstrappedSession.value?.payload.attemptId
      ? latestSubmittedAttempt.value
      : null;
  const receipt = submissionState.value;
  return (
    <>
      <ResultsHeader {...props} />
      <main class="completion-panel">
        <Tick />
        <h1>Assessment submitted</h1>
        {attempt && <p class="result-meta">{submitted(attempt)}</p>}
        {historyErrorMessage.value ? <HistoryError /> : <Score attempt={attempt} />}
        <button type="button" class="primary-action" onClick={() => props.navigateTo("history")}>
          View results <span aria-hidden="true">→</span>
        </button>
        {receipt.status === "confirmed" && (
          <details>
            <summary>Submission receipt</summary>
            <code>{receipt.receiptId}</code>
          </details>
        )}
      </main>
    </>
  );
}

import { TeamDiscussion } from "./TeamDiscussion";
export default function StudentResults(props: Navigation) {
  const {
    assessmentHistory,
    latestSubmittedAttempt,
    historyLoading,
    historyErrorMessage,
    entryMode,
    accessCodeForm,
    launchAccessCode,
    rendererConfiguration,
  } = useHarborRuntime();

  const history = assessmentHistory.value;
  const latest = latestSubmittedAttempt.value;
  const earlier = history?.attempts.filter((a) => a.attemptId !== latest?.attemptId) ?? [];
  const theme = rendererConfiguration.value
    ? resolveRendererColorTheme(rendererConfiguration.value)
    : "qti3-player-color-default";
  return (
    <section class={`session-page student-results ${theme}`}>
      <ResultsHeader {...props} />
      <main class="result-sheet" data-testid="history-attempt-list">
        <div class="result-heading">
          <div>
            <h1>Results</h1>
            {latest && (
              <p class="result-meta">
                Submitted {submitted(latest)} · {latest.answeredItemCount} of {latest.itemCount}{" "}
                answered
              </p>
            )}
          </div>
          {latest && <Score attempt={latest} latest />}
        </div>
        <HistoryError />
        {latest && entryMode.value === "preview" && (
          <details class="result-meta">
            <summary>Practice reference</summary>
            <code data-testid="practice-reference">{latest.attemptId}</code>
          </details>
        )}
        {latest && history?.teamActivity && (
          <TeamDiscussion key={latest.attemptId} id={latest.attemptId} />
        )}
        {history?.followUp?.length ? (
          <StudentChecklist
            tasks={history.followUp}
            title={history.assessment.assignmentTitle ?? history.assessment.title}
          />
        ) : null}
        {!latest && !historyErrorMessage.value && (
          <p>{historyLoading.value ? "Loading results…" : "No submitted attempts yet."}</p>
        )}
        {latest && <AttemptReview key={latest.attemptId} attempt={latest} />}
        {earlier.length > 0 && (
          <section class="prior-results">
            <h2>Other attempts</h2>
            {earlier.map((attempt) => (
              <PreviousAttempt key={attempt.attemptId} attempt={attempt} />
            ))}
          </section>
        )}
        {entryMode.value === "access-code" && accessCodeForm.accessCode.trim() && (
          <footer>
            <button type="button" class="secondary-action" onClick={() => void launchAccessCode()}>
              Retake assessment
            </button>
          </footer>
        )}
      </main>
    </section>
  );
}

function PreviousAttempt({ attempt }: { attempt: Attempt }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>
        {submitted(attempt)} ·{" "}
        {attempt.totalScore == null
          ? "Submitted"
          : attempt.maxScore == null
            ? attempt.totalScore
            : attempt.totalScore + " / " + attempt.maxScore}
      </summary>
      {expanded && attempt.releases?.length && <Score attempt={attempt} />}
      {expanded && <AttemptReview attempt={attempt} />}
    </details>
  );
}

function AttemptReview({ attempt }: { attempt: Attempt }) {
  const [data, setData] = useState<AnswerFeedbackResponse | null>(null);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  const ready =
    attempt.finalization?.status !== "pending" &&
    attempt.finalization?.status !== "failed" &&
    (attempt.resultStatus === "complete" || attempt.resultStatus === "rescored");
  useEffect(() => {
    if (!ready || attempt.stagedAssessment) return;
    const controller = new AbortController();
    setError(false);
    loadAnswerFeedback(attempt.attemptId, { signal: controller.signal })
      .then(setData)
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [attempt.attemptId, ready, attempt.stagedAssessment, reload]);
  if (attempt.stagedAssessment)
    return <StagedAssessmentSummary summary={attempt.stagedAssessment} />;
  if (!ready) return null;
  const questions = new Map(data?.review?.map((question) => [question.itemId, question]));
  const feedback = new Map<string, AnswerFeedbackResponse["items"][number][]>();
  for (const item of data?.items ?? []) {
    const entries = feedback.get(item.itemId) ?? [];
    entries.push(item);
    feedback.set(item.itemId, entries);
  }
  const revision = attempt.latestScoreRevision;
  return (
    <section aria-label="Answer feedback" class="student-review">
      {revision && (
        <p data-testid="history-score-revision-note">Score amended · {revision.reason}</p>
      )}
      {error ? (
        <div role="alert" class="review-error">
          Answer feedback is unavailable.{" "}
          <button type="button" class="text-action" onClick={() => setReload((n) => n + 1)}>
            Try again
          </button>
        </div>
      ) : !data ? (
        <p role="status">Loading question review…</p>
      ) : !data.review?.length ? (
        <p>Question review isn’t available for this attempt.</p>
      ) : (
        attempt.items.map((item, index) => {
          const question = questions.get(item.itemId);
          if (!question) return null;
          const explanations = feedback.get(item.itemId) ?? [];
          const full = item.maxScore != null && item.maxScore > 0 && item.score === item.maxScore;
          const title = question.prompt || question.answers[0]?.prompt || item.itemTitle;
          return (
            <article class="review-question" key={item.itemId}>
              <div class="review-row">
                <h2>Question {index + 1}</h2>
                <span class="item-mark" data-full={full}>
                  {full && <Tick />}
                  {item.score == null
                    ? "Not scored"
                    : item.maxScore == null
                      ? item.score
                      : item.score + " / " + item.maxScore}
                  {item.scoreAmended ? " · Amended" : ""}
                </span>
              </div>
              <h3>{title}</h3>
              {(question.answers.length
                ? question.answers
                : [{ prompt: "", selected: item.responseSummary, solution: null }]
              ).map((answer, i) => (
                <div class="answer-block" key={i}>
                  {answer.prompt && answer.prompt !== title && <p>{answer.prompt}</p>}
                  <dl>
                    <div>
                      <dt>Your answer</dt>
                      <dd>
                        {answer.selected ||
                          (item.answered
                            ? item.responseSummary || "Response recorded"
                            : "No answer")}
                      </dd>
                    </div>
                    {answer.solution && (
                      <div>
                        <dt>Correct answer</dt>
                        <dd>{answer.solution}</dd>
                      </div>
                    )}
                  </dl>
                </div>
              ))}
              {(explanations.length > 0 || item.manualFeedback) && (
                <div class="review-explanation" data-full={full}>
                  {full ? (
                    <Tick />
                  ) : (
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 24 24"
                      width="22"
                      height="22"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.8"
                    >
                      <path d="M9 17c0-3-4-4-4-8a7 7 0 1 1 14 0c0 4-4 5-4 8zM10 21h4" />
                    </svg>
                  )}
                  <div>
                    {explanations.map((f) => f.content.map(renderSafeContentNode))}
                    {item.manualFeedback && (
                      <p>
                        <strong>Instructor feedback</strong> {item.manualFeedback}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </article>
          );
        })
      )}
    </section>
  );
}
