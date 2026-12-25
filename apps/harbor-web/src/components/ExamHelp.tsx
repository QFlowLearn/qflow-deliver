import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { HelpState } from "@harbor/attempt-protocol";
import { contactStaff } from "@/lib/runtime-session";
import { useHarborRuntime } from "@/lib/harbor-runtime";

export function ExamHelp({ attempt }: { attempt: string }) {
  const runtime = useHarborRuntime();
  const [signal, setSignal] = useState<HelpState>();
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState(false);
  const overlay = useRef<HTMLDialogElement>(null);
  const contact = useCallback(
    async (request = false) => {
      if (request) setSending(true);
      try {
        const next = await contactStaff(
          attempt,
          request,
          runtime.pendingReplayCount.value,
          runtime.submissionState.value.status === "pending",
          runtime.bootstrappedSession.value?.payload.helpAccess,
          runtime.bootstrappedSession.value?.payload.session.transferredAt,
        );
        setSignal(next);
        if (request) setFailed(false);
        if (next.paused) {
          if (!overlay.current?.open) overlay.current?.showModal();
        } else {
          const resumed = overlay.current?.open;
          overlay.current?.close();
          if (
            next.revision !== runtime.policyState.value.overlayRevision &&
            !runtime.deliveryBusy.value
          )
            await runtime.refreshAttemptPolicy();
          if (resumed && runtime.pendingReplayCount.value) await runtime.retryPendingWork();
        }
      } catch {
        if (request) setFailed(true);
      } finally {
        if (request) setSending(false);
      }
    },
    [attempt, runtime],
  );
  useEffect(() => {
    const poll = () => void contact();
    poll();
    const timer = setInterval(poll, 5000);
    window.addEventListener("online", poll);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", poll);
    };
  }, [attempt, contact]);
  const controls = (
    <>
      <button
        class="text-action session-utility-action"
        type="button"
        disabled={sending || signal?.help === "Sent" || signal?.help === "Acknowledged"}
        onClick={() => void contact(true)}
      >
        Request help
      </button>
      <span role="status">
        {failed
          ? "Help not confirmed. Reconnect and retry or alert staff."
          : sending
            ? "Sending…"
            : signal?.help
              ? "Help · " + signal.help
              : ""}
      </span>
    </>
  );
  return (
    <>
      {signal?.continuity && <p role="alert">{signal.continuity}</p>}
      {!signal?.paused && controls}
      <dialog
        class="readiness"
        ref={overlay}
        aria-label="Exam paused"
        onCancel={(e) => e.preventDefault()}
      >
        <h2>Exam paused</h2>
        <p>Your time is protected. Keep this window open until staff resume the exam.</p>
        {signal?.paused && controls}
      </dialog>
    </>
  );
}
