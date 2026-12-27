import { toolSummary, toolSections } from "@harbor/attempt-protocol";
import { formatTimer, formatTimerDuration } from "./session/session-page-helpers";
import { resolveRendererPnp, resolveRendererSessionControl } from "@/lib/runtime-session";
import type { HarborPage } from "@/App";
import { useHarborRuntime } from "@/lib/harbor-runtime";

export default function HarborDetailsPage(props: { navigateTo: (page: HarborPage) => void }) {
  const {
    bootstrappedSession,
    currentClientSessionId,
    deliveryBusy,
    deliveryTiming,
    itemReady,
    launchActorLabel,
    policyOverlayStatusLabel,
    policyRefreshStatus,
    refreshAttemptPolicy,
    policyState,
    sessionTitle,
    rendererAccommodationStatusLabel,
  } = useHarborRuntime();

  if (!bootstrappedSession.value) {
    return (
      <section class="empty-state">
        <h1>No session yet</h1>
        <button class="primary-action" type="button" onClick={() => props.navigateTo("launch")}>
          Launch
        </button>
      </section>
    );
  }

  const session = bootstrappedSession.value;
  const policy = session.payload.deliveryPolicy;
  const controls = resolveRendererSessionControl(policyState.value);
  const supports = resolveRendererPnp(policyState.value);
  const timing = deliveryTiming.value;
  const extraTime = policyState.value.timing.additionalTimeSeconds;
  const linear = policy.navigationMode === "linear";
  return (
    <section class="details-page">
      <section class="details-intro">
        <div>
          <h1>Timing &amp; rules</h1>
          <p class="card-copy">{sessionTitle.value}</p>
        </div>
        <button class="primary-action" type="button" onClick={() => props.navigateTo("session")}>
          Back to assessment
        </button>
      </section>
      <section class="details-grid">
        <article class="detail-card">
          <div class="card-header">
            <h2>Time remaining</h2>
            <button
              class="secondary-action"
              type="button"
              disabled={deliveryBusy.value}
              data-testid="refresh-policy-button"
              onClick={() => void refreshAttemptPolicy()}
            >
              Refresh
            </button>
          </div>
          <strong class="remaining-time" data-testid="remaining-time-seconds">
            {timing.remainingTimeSeconds === null
              ? "No time limit"
              : formatTimer(timing.remainingTimeSeconds)}
          </strong>
          {policy.timeLimitSeconds !== null && (
            <p class="detail-copy">Time limit: {formatTimerDuration(policy.timeLimitSeconds)}</p>
          )}
          {extraTime > 0 && <p class="detail-copy">Extra time: {formatTimerDuration(extraTime)}</p>}
          {timing.softCloseAt && (
            <p class="detail-copy">
              Time ends{" "}
              <time data-testid="soft-close-at" dateTime={timing.softCloseAt}>
                {new Date(timing.softCloseAt).toLocaleString()}
              </time>
            </p>
          )}
          {timing.acceptUntil && timing.acceptUntil !== timing.softCloseAt && (
            <p class="detail-copy">
              Submit by{" "}
              <time data-testid="accept-until" dateTime={timing.acceptUntil}>
                {new Date(timing.acceptUntil).toLocaleString()}
              </time>
            </p>
          )}
        </article>
        <article class="detail-card">
          <h2>Assessment rules</h2>
          <details>
            <summary>Exam tools</summary>
            {toolSections(policy.toolkit).map((t, i) => (
              <p key={i}>
                {i ? "Section " + policy.toolkit?.sections[i - 1]?.id : "Exam"} · {toolSummary(t)}
              </p>
            ))}
            <p>
              Only listed tools and approved supports are available. Marks and notes are private to
              each question in this tab. Reload here to recover them. They do not transfer to a
              replacement device and clear on submission.
            </p>
          </details>
          <dl class="rule-list">
            <div>
              <dt>Attempts allowed</dt>
              <dd>{policy.maxAttempts}</dd>
            </div>
            <div>
              <dt>Question order</dt>
              <dd>{linear ? "In sequence" : "Any order"}</dd>
            </div>
            <div>
              <dt>Review earlier answers</dt>
              <dd>{!linear && controls.allow_review ? "Allowed" : "Unavailable"}</dd>
            </div>
            {!controls.allow_skipping && (
              <div>
                <dt>Skip questions</dt>
                <dd>Unavailable</dd>
              </div>
            )}
            {supports.layoutSingleColumn && (
              <div>
                <dt>Layout</dt>
                <dd>Single column</dd>
              </div>
            )}
            {supports.glossaryOnScreen && (
              <div>
                <dt>Glossary</dt>
                <dd>Available</dd>
              </div>
            )}
          </dl>
        </article>
        <article class="detail-card session-information">
          <h2>{launchActorLabel.value}</h2>
          <p class="detail-copy">{itemReady.value ? "Question ready" : "Preparing question"}</p>
          <details class="technical-disclosure">
            <summary>Technical details</summary>
            <p class="card-copy" data-testid="policy-overlay-status">
              {policyOverlayStatusLabel.value}
            </p>
            <p class="card-copy" data-testid="renderer-accommodation-status">
              {rendererAccommodationStatusLabel.value}
            </p>
            <p class="detail-note-inline">{policyRefreshStatus.value}</p>
            <div class="detail-note">
              <span class="detail-note-label">Client session</span>
              <span data-testid="client-session-id" class="mono">
                {currentClientSessionId.value || "not bound"}
              </span>
            </div>
            <div class="detail-note">
              <span class="detail-note-label">Manifest key</span>
              <span class="mono">{session.payload.manifest.manifestObjectKey}</span>
            </div>
          </details>
        </article>
      </section>
    </section>
  );
}
