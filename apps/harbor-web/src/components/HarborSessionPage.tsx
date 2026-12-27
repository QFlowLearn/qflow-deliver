import { ExamTools } from "./session/ExamTools";
import { usePrivateWork, blank, countWork } from "./session/private-work";
import { defaultTools } from "@harbor/attempt-protocol";
import { useState } from "preact/hooks";
import { ClearResponses } from "./session/ClearResponses";
import { useEffect, useRef } from "preact/hooks";
import { RecoveryPanel } from "./RecoveryPanel";
import { SupportHelp } from "./SupportHelp";
import { ExamHelp } from "./ExamHelp";
import { groupText } from "@/lib/group-language";
import { GroupMaterial } from "./session/GroupMaterial";
import { reportUiError } from "@/lib/ui-errors";
import { Completion } from "./session/StudentResults";
import { defineQtiRendererHost, resolveRendererColorTheme } from "@harbor/renderer-adapter";
import type { HarborPage } from "@/App";
import { useHarborRuntime } from "@/lib/harbor-runtime";
import { SessionRendererShell } from "@/components/session/SessionRendererShell";
import { useHarborSessionPageState } from "@/components/session/useHarborSessionPageState";

export default function HarborSessionPage(props: { navigateTo: (page: HarborPage) => void }) {
  defineQtiRendererHost();

  const runtime = useHarborRuntime();
  const {
    errorMessage,
    attemptClient,
    attemptEditingLocked,
    bootstrappedSession,
    canNavigateBackward,
    canNavigateForward,
    currentItemId,
    currentItemPayload,
    currentItemPositionLabel,
    currentItemTitle,
    deliveryBusy,
    deliveryState,
    highestCommittedSequence,
    itemReady,
    latestSubmittedScoreLabel,
    navigateItem,
    nextSequenceNumber,
    pendingReplayCount,
    submitAdaptiveAnswer,
    rendererConfiguration,
    lastConfirmedSaveAt,
    responseSaveStatus,
    replayStatus,
    retryPendingWork,
    runtimeManifest,
    sessionTitle,
    submitAttempt,
    submitStatusLabel,
    submissionState,
  } = runtime;

  const state = useHarborSessionPageState(runtime);
  const item = currentItemId.value;
  const ready = itemReady.value;
  const previousItem = useRef(item);
  useEffect(() => {
    if (!ready || !item) return;
    if (
      previousItem.current &&
      previousItem.current !== item &&
      !document.querySelector(".group-progress")
    ) {
      document.querySelector<HTMLElement>('[data-testid="current-item-position"]')?.focus();
    }
    previousItem.current = item;
  }, [item, ready]);
  const showDebugPanel = shouldShowSessionDebugPanel();

  const sessionData = bootstrappedSession.value?.payload;
  const { pages, save, warning } = usePrivateWork(
    sessionData?.attemptId,
    sessionData?.assessmentVersionId,
    deliveryState.value === "submitted" || submissionState.value.status === "confirmed",
  );
  const [timerHidden, hideTimer] = useState(false);
  const tools = currentItemPayload.value?.item.tools ?? defaultTools;
  const practice = bootstrappedSession.value?.payload.attemptId.startsWith("practice_");
  if (!bootstrappedSession.value) {
    return (
      <section class="empty-state">
        <h1>No session</h1>
        <button class="primary-action" type="button" onClick={() => props.navigateTo("launch")}>
          Launch
        </button>
      </section>
    );
  }

  const submitted =
    deliveryState.value === "submitted" &&
    submissionState.value.status !== "review_required" &&
    submissionState.value.status !== "pending";
  const sequence = Boolean(runtimeManifest.value?.testSequence);
  const inventory = runtimeManifest.value;
  const stage = inventory?.items[currentItemId.value ?? ""]?.stage;
  const incomplete = inventory && Object.values(inventory.items).some((i) => i.stage?.hidden);
  const noPrevious =
    inventory &&
    inventory.itemOrder
      .slice(0, inventory.itemOrder.indexOf(currentItemId.value ?? ""))
      .every((id) => inventory.items[id]?.stage?.locked);
  const single = !sequence && runtimeManifest.value?.itemOrder.length === 1;
  const adaptive = !sequence && currentItemPayload.value?.item.adaptive === true;
  const completed = adaptive && currentItemPayload.value?.item.adaptiveCompleted === true;
  const needsAnswer = adaptive && !completed;
  const finishInFooter =
    !state.previewRestartRequired.value &&
    Boolean(currentItemPayload.value) &&
    ((single && !needsAnswer) || (completed && !canNavigateForward.value));
  const preview = state.responsePreview.value;
  const captured = runtime.capturedItemStates.value;
  const counts = countWork(
    inventory?.itemOrder ?? [],
    pages,
    preview?.id === item && item && preview?.state
      ? { ...captured, [item]: preview.state }
      : captured,
  );
  const summary =
    counts.answered +
    " answered · " +
    counts.remaining.length +
    " unanswered · " +
    counts.flagged +
    " flagged · " +
    counts.crossed +
    " crossed out";
  const finishButton = (
    <button
      class={finishInFooter ? "primary-action finish-action" : "secondary-action finish-action"}
      type="button"
      disabled={
        incomplete ||
        deliveryBusy.value ||
        attemptEditingLocked.value ||
        !attemptClient.value ||
        state.previewRestartRequired.value
      }
      data-testid="submit-attempt-button"
      onClick={() => {
        if (
          !sequence &&
          Object.values(pages).some(
            (p) => p.flag || p.note || p.marks.length || p.crossed.length,
          ) &&
          !window.confirm(
            summary +
              "\nSubmit your responses and finish? Blank answers stay blank. Private notes and marks will be cleared. You cannot return.",
          )
        )
          return;
        submitAttempt().catch(reportUiError);
      }}
    >
      Finish assessment
    </button>
  );

  return (
    <section
      data-submitted={deliveryState.value === "submitted"}
      class={`session-page ${
        rendererConfiguration.value
          ? resolveRendererColorTheme(rendererConfiguration.value)
          : "qti3-player-color-default"
      }`}
    >
      {!submitted && errorMessage.value && (
        <section role="alert" class="assessment-empty assessment-empty--error">
          <p>{errorMessage.value}</p>
        </section>
      )}
      <div class="session-instrumentation" hidden aria-hidden="true">
        <span data-testid="attempt-id">{bootstrappedSession.value.payload.attemptId}</span>
        <span data-testid="assessment-version-id">
          {bootstrappedSession.value.payload.assessmentVersionId}
        </span>
        <span data-testid="current-item-id">{currentItemId.value ?? "pending"}</span>
        <span data-testid="delivery-state">{deliveryState.value}</span>
        <span data-testid="highest-committed-sequence">{highestCommittedSequence.value}</span>
        <span data-testid="next-sequence-number">{nextSequenceNumber.value}</span>
        <span data-testid="pending-event-count">{pendingReplayCount.value}</span>
        <span data-testid="submitted-score-label">{latestSubmittedScoreLabel.value}</span>
        <span data-testid="response-save-status">{responseSaveStatus.value}</span>
        <span data-testid="last-confirmed-save">{lastConfirmedSaveAt.value ?? ""}</span>
        <span data-testid="replay-status">{replayStatus.value}</span>
        <span data-testid="submit-status">{submitStatusLabel.value}</span>
        <span data-testid="submission-state">{submissionState.value.status}</span>
        <span data-testid="submission-receipt">
          {submissionState.value.status === "confirmed" ? submissionState.value.receiptId : ""}
        </span>
      </div>
      <div class="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
        {state.timerPoliteAnnouncement.value}
      </div>
      <div class="visually-hidden" role="alert" aria-live="assertive" aria-atomic="true">
        {state.timerAssertiveAnnouncement.value}
      </div>

      {submitted ? (
        practice ? (
          <section class="assessment-card">
            <h1>Ungraded practice</h1>
            <SupportHelp actor="practice" practice={bootstrappedSession.value.payload.attemptId} />
            <p role="status">
              {submissionState.value.status === "confirmed"
                ? "Practice receipt " + submissionState.value.receiptId
                : "Waiting for confirmation"}
            </p>
            <p>Check this device from home to verify readiness. A saved answer is required.</p>
            <button type="button" class="primary-action" onClick={() => props.navigateTo("home")}>
              Return home
            </button>
          </section>
        ) : (
          <>
            {runtime.recoverySummary.value.review.length > 0 && <RecoveryPanel />}
            {bootstrappedSession.value.payload.launch.actor.kind === "student-learner" && (
              <ExamHelp submitted attempt={bootstrappedSession.value.payload.attemptId} />
            )}
            <Completion navigateTo={props.navigateTo} />
          </>
        )
      ) : (
        <>
          <header class="assessment-topbar">
            <div class="assessment-topbar__main">
              <div class="assessment-brand">
                <strong class="qflow-wordmark">
                  <span>QFlow</span>
                  <span>Learn</span>
                </strong>
                <span>{practice ? "Ungraded practice" : sessionTitle.value}</span>
              </div>

              {(state.showStatePill.value ||
                state.timerIsBounded.value ||
                state.showSyncStatusPill.value) && (
                <div class="assessment-status-cluster">
                  {state.showStatePill.value && (
                    <span class="status-pill status-pill--state">
                      {state.studentStateLabel.value}
                    </span>
                  )}
                  {state.timerIsBounded.value && tools.timer === "optional" && (
                    <button
                      class="session-utility-action"
                      type="button"
                      onClick={() => hideTimer(!timerHidden)}
                    >
                      {timerHidden ? "Show time" : "Hide time"}
                    </button>
                  )}
                  {state.timerIsBounded.value && (
                    <span
                      class="status-pill status-pill--timer"
                      data-bounded={state.timerIsBounded.value}
                      role="timer"
                      aria-live="off"
                      aria-label={state.timerAriaLabel.value}
                    >
                      {timerHidden && tools.timer === "optional"
                        ? "Time hidden"
                        : state.timerLabel.value}
                    </span>
                  )}
                  {state.showSyncStatusPill.value && (
                    <span
                      class="status-pill status-pill--sync"
                      data-tone={state.syncStatusTone.value}
                      aria-live="off"
                      data-testid="student-sync-status"
                    >
                      {state.syncStatusLabel.value === "No response changes yet"
                        ? "No changes yet"
                        : state.syncStatusLabel.value}
                    </span>
                  )}
                </div>
              )}

              <div class="assessment-topbar__actions">
                {practice && (
                  <SupportHelp
                    actor="practice"
                    practice={bootstrappedSession.value.payload.attemptId}
                  />
                )}
                {!practice &&
                  bootstrappedSession.value.payload.launch.actor.kind === "student-learner" && (
                    <ExamHelp
                      key={bootstrappedSession.value.payload.attemptId}
                      attempt={bootstrappedSession.value.payload.attemptId}
                    />
                  )}
                <button
                  class="text-action session-utility-action"
                  type="button"
                  data-testid="session-home-button"
                  onClick={() => {
                    if (
                      !runtime.unresolvedWork.value ||
                      window.confirm("Work may remain on this device. Leave before confirmation?")
                    )
                      props.navigateTo("home");
                  }}
                >
                  Home
                </button>
                <button
                  class="text-action session-utility-action"
                  type="button"
                  data-testid="nav-link-details"
                  onClick={() => props.navigateTo("details")}
                >
                  Timing & rules
                </button>
                {!finishInFooter && finishButton}
              </div>
            </div>
            {!single && (
              <div
                class="assessment-progress-bar"
                role="progressbar"
                aria-valuenow={state.currentItemOrdinal.value}
                aria-valuemin={0}
                aria-valuemax={
                  runtimeManifest.value?.testSequence?.target ??
                  runtimeManifest.value?.itemOrder.length ??
                  0
                }
                aria-label={currentItemPositionLabel.value}
              >
                <span style={{ width: state.progressPercent.value }} />
              </div>
            )}
          </header>

          <main class="assessment-workspace">
            <section class="assessment-item-panel">
              {!practice && <RecoveryPanel />}
              <section class="item-context">
                <h1 tabIndex={-1} data-testid="current-item-position">
                  {currentItemPositionLabel.value}
                </h1>
                <div class="item-meta-row">
                  {state.currentItemPointLabel.value && (
                    <span>{state.currentItemPointLabel.value}</span>
                  )}
                  {state.currentItemTimeDependent.value && (
                    <span data-testid="time-dependent-item-cue">Timed scoring</span>
                  )}
                </div>
                {item &&
                  ready &&
                  !completed &&
                  !attemptEditingLocked.value &&
                  !state.previewRestartRequired.value &&
                  !stage?.locked &&
                  currentItemPayload.value?.item.id === item && (
                    <ExamTools
                      key={JSON.stringify([sessionData?.attemptId, item])}
                      tools={tools}
                      shell={state.rendererShell}
                      work={pages[item] ?? blank}
                      save={(v) => save(item, v)}
                    />
                  )}
                {warning && (
                  <p role="alert">
                    Tab storage unavailable. Private work cannot be recovered after reload.
                  </p>
                )}
              </section>

              {state.sessionNotice.value && (
                <section
                  class="session-notice"
                  data-tone={state.sessionNotice.value.tone}
                  role={
                    state.sessionNotice.value.title === "Connection interrupted" && !practice
                      ? undefined
                      : "status"
                  }
                >
                  <div>
                    <h2>{state.sessionNotice.value.title}</h2>
                    <p>{state.sessionNotice.value.body}</p>
                    {submissionState.value.status === "confirmed" && (
                      <p class="submission-receipt">
                        Receipt <code>{submissionState.value.receiptId}</code>
                      </p>
                    )}
                  </div>
                  <div class="notice-actions">
                    {state.showRetrySync.value && (
                      <button
                        class="secondary-action"
                        type="button"
                        data-testid="retry-pending-button"
                        onClick={() => {
                          retryPendingWork().catch(reportUiError);
                        }}
                      >
                        Try Sync Again
                      </button>
                    )}
                    {deliveryState.value === "submitted" && (
                      <button
                        class="primary-action"
                        type="button"
                        onClick={() => props.navigateTo("history")}
                      >
                        View results
                      </button>
                    )}
                  </div>
                </section>
              )}

              {!runtimeManifest.value?.testSequence &&
                state.itemNavigationEntries.value.length > 1 && (
                  <section class="item-progress-strip" aria-label="Assessment progress">
                    <div
                      class="item-step-row"
                      role="toolbar"
                      aria-label="Question navigator"
                      aria-orientation="horizontal"
                      aria-describedby={
                        state.itemNavigatorFeedback.value ? "item-navigation-feedback" : undefined
                      }
                    >
                      {state.itemNavigationEntries.value.map((entry) => (
                        <button
                          key={entry.itemId}
                          ref={(element) => state.setItemStepRef(entry.itemId, element)}
                          class="item-step"
                          type="button"
                          title={entry.titleLabel}
                          data-state={entry.state}
                          data-locked={entry.unavailableReason ? "true" : undefined}
                          data-lock-reason={entry.unavailableReason || undefined}
                          data-feedback={
                            state.itemNavigatorFeedback.value?.itemId === entry.itemId
                              ? "true"
                              : undefined
                          }
                          tabIndex={entry.itemId === state.rovingItemStepId.value ? 0 : -1}
                          data-flag={pages[entry.itemId]?.flag ? "yes" : undefined}
                          aria-label={
                            entry.ariaLabel + (pages[entry.itemId]?.flag ? ", flagged" : "")
                          }
                          aria-current={entry.state === "current" ? "step" : undefined}
                          aria-disabled={entry.unavailableReason ? "true" : undefined}
                          data-testid="item-progress-step"
                          onFocus={() => {
                            state.focusedItemStepId.value = entry.itemId;
                          }}
                          onKeyDown={(event) => state.handleItemStepKeydown(event, entry)}
                          onClick={() => state.handleItemStepActivation(entry)}
                        >
                          {entry.label}
                        </button>
                      ))}
                    </div>

                    {state.itemNavigatorFeedback.value && (
                      <div
                        id="item-navigation-feedback"
                        class="item-navigation-feedback"
                        data-tone={state.itemNavigatorFeedback.value.tone}
                        role="status"
                        aria-live="polite"
                        data-testid="item-navigation-feedback"
                      >
                        <strong>{state.itemNavigatorFeedback.value.title}</strong>
                        <span>{state.itemNavigatorFeedback.value.body}</span>
                      </div>
                    )}
                  </section>
                )}

              {state.previewRestartRequired.value ? (
                <section role="alert" class="assessment-empty assessment-empty--error">
                  <h2>This saved preview can’t be resumed</h2>
                  <p>
                    Its shuffled answer order is missing. Start a new preview; the previous preview
                    stays saved.
                  </p>
                  <button
                    type="button"
                    class="primary-action"
                    disabled={runtime.loading.value}
                    onClick={() => {
                      const session = bootstrappedSession.value;
                      if (!session || session.mode !== "preview") return;
                      runtime
                        .launchPreview({
                          assessmentVersionId: session.payload.assessmentVersionId,
                          actorId: session.payload.launch.actor.id ?? "",
                          actorDisplayName:
                            session.payload.launch.actor.displayName ?? "Instructor Preview",
                        })
                        .catch(reportUiError);
                    }}
                  >
                    Start new preview
                  </button>
                </section>
              ) : (
                <div
                  inert={
                    attemptEditingLocked.value ||
                    !itemReady.value ||
                    (Boolean(runtimeManifest.value?.testSequence) && deliveryBusy.value)
                  }
                  aria-busy={deliveryBusy.value || !itemReady.value}
                >
                  {stage && currentItemPayload.value && (
                    <GroupMaterial
                      item={currentItemPayload.value.item}
                      index={stage.index}
                      size={stage.size}
                      locks={!!stage.next}
                    />
                  )}
                  <SessionRendererShell {...state.rendererShell} completed={completed} />
                  {currentItemPayload.value && !completed && !stage?.locked && (
                    <ClearResponses
                      key={currentItemPayload.value.item.id}
                      xml={currentItemPayload.value.item.xml}
                      disabled={
                        !itemReady.value || attemptEditingLocked.value || deliveryBusy.value
                      }
                    />
                  )}
                </div>
              )}

              {currentItemPayload.value && !state.previewRestartRequired.value && (
                <>
                  {!sequence && (
                    <details class="exam-counts">
                      <summary>{summary}</summary>
                      <p>
                        Finish submits selected answers and written responses. Blank answers stay
                        blank. Private work clears and you cannot return.
                      </p>
                      {(
                        [
                          ["Unanswered", counts.remaining],
                          ["Flagged", counts.flags],
                        ] as const
                      ).map(
                        ([label, numbers]) =>
                          numbers.length > 0 && (
                            <div class="exam-actions" key={label}>
                              <strong>{label}</strong>
                              {numbers.map((n) => {
                                const entry = state.itemNavigationEntries.value[n - 1];
                                return entry?.canNavigate ? (
                                  <button
                                    class="session-utility-action"
                                    type="button"
                                    key={n}
                                    aria-label={"Go to " + label.toLowerCase() + " question " + n}
                                    onClick={() => state.handleItemStepActivation(entry)}
                                  >
                                    {n}
                                  </button>
                                ) : (
                                  <span key={n}>{n}</span>
                                );
                              })}
                            </div>
                          ),
                      )}
                    </details>
                  )}
                  <footer class="assessment-nav-footer">
                    {!sequence && !single && (
                      <button
                        class="secondary-action previous-action"
                        type="button"
                        disabled={
                          deliveryBusy.value ||
                          attemptEditingLocked.value ||
                          !attemptClient.value ||
                          noPrevious ||
                          !canNavigateBackward.value
                        }
                        data-testid="previous-item-button"
                        onClick={() => {
                          state.stopTextToSpeech("previous-item");
                          navigateItem("previous").catch(reportUiError);
                        }}
                      >
                        Previous
                      </button>
                    )}

                    {needsAnswer && (
                      <button
                        class="primary-action"
                        type="button"
                        disabled={
                          deliveryBusy.value ||
                          attemptEditingLocked.value ||
                          !attemptClient.value ||
                          !itemReady.value
                        }
                        data-testid="submit-adaptive-answer-button"
                        onClick={() => {
                          submitAdaptiveAnswer().catch(reportUiError);
                        }}
                      >
                        Submit answer
                      </button>
                    )}

                    {finishInFooter
                      ? finishButton
                      : !single && (
                          <button
                            class={needsAnswer ? "secondary-action" : "primary-action"}
                            type="button"
                            disabled={
                              deliveryBusy.value ||
                              attemptEditingLocked.value ||
                              !attemptClient.value ||
                              !canNavigateForward.value ||
                              !itemReady.value ||
                              (Boolean(runtimeManifest.value?.testSequence) &&
                                pendingReplayCount.value > 0)
                            }
                            data-testid="next-item-button"
                            onClick={() => {
                              state.stopTextToSpeech("next-item");
                              navigateItem("next").catch(reportUiError);
                            }}
                          >
                            {stage?.next
                              ? groupText.next
                              : runtimeManifest.value?.testSequence
                                ? "Submit answer"
                                : "Next"}
                          </button>
                        )}
                  </footer>
                  {showDebugPanel && (
                    <details class="session-debug-panel">
                      <summary>Debug</summary>
                      <dl>
                        <div>
                          <dt>Attempt</dt>
                          <dd>{bootstrappedSession.value.payload.attemptId}</dd>
                        </div>
                        <div>
                          <dt>Version</dt>
                          <dd>{bootstrappedSession.value.payload.assessmentVersionId}</dd>
                        </div>
                        <div>
                          <dt>Item</dt>
                          <dd>{currentItemId.value ?? "pending"}</dd>
                        </div>
                        <div class="session-debug-panel__wide">
                          <dt>Source title</dt>
                          <dd>{currentItemTitle.value}</dd>
                        </div>
                        <div>
                          <dt>Delivery</dt>
                          <dd>{deliveryState.value}</dd>
                        </div>
                        <div>
                          <dt>Committed</dt>
                          <dd>{highestCommittedSequence.value}</dd>
                        </div>
                        <div>
                          <dt>Next sequence</dt>
                          <dd>{nextSequenceNumber.value}</dd>
                        </div>
                        <div>
                          <dt>Pending</dt>
                          <dd>{pendingReplayCount.value}</dd>
                        </div>
                        <div>
                          <dt>Renderer</dt>
                          <dd>{itemReady.value ? "ready" : "mounting"}</dd>
                        </div>
                        <div class="session-debug-panel__wide">
                          <dt>Replay</dt>
                          <dd>{replayStatus.value}</dd>
                        </div>
                        <div class="session-debug-panel__wide">
                          <dt>Submit</dt>
                          <dd>{submitStatusLabel.value}</dd>
                        </div>
                      </dl>
                    </details>
                  )}
                </>
              )}
            </section>
          </main>
        </>
      )}
    </section>
  );
}

function shouldShowSessionDebugPanel(): boolean {
  const url = new URL(window.location.href);
  return (
    url.searchParams.get("debug") === "1" ||
    url.hostname === "localhost" ||
    url.hostname === "127.0.0.1"
  );
}
