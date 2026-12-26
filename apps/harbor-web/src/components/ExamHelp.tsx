import { SupportHelp } from "./SupportHelp";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { HelpState } from "@harbor/attempt-protocol";
import { contactStaff } from "@/lib/runtime-session";
import { useHarborRuntime } from "@/lib/harbor-runtime";

export function ExamHelp({ attempt, submitted = false }: { attempt: string; submitted?: boolean }) {
  const runtime = useHarborRuntime();
  const [signal, setSignal] = useState<HelpState>();
  const key = "support-pending:" + attempt;
  const [failed, setFailed] = useState(() => {
    try {
      return sessionStorage.getItem(key) ? "Saved on this device only." : "";
    } catch {
      return "";
    }
  });
  const [sending, setSending] = useState(false);
  const overlay = useRef<HTMLDialogElement>(null);
  const contact = useCallback(
    async (request = false, symptom?: string) => {
      if (request) setSending(true);
      try {
        const next = await contactStaff(
          attempt,
          request,
          runtime.pendingReplayCount.value,
          runtime.submissionState.value.status === "pending",
          runtime.bootstrappedSession.value?.payload.helpAccess,
          runtime.bootstrappedSession.value?.payload.session.transferredAt,
          symptom,
          true,
        );
        setSignal(next);
        if (next.contactAt && runtime.offlineWindow.complete.value) {
          try {
            localStorage.setItem("last-contact:" + attempt, String(Date.parse(next.contactAt)));
            runtime.offlineWindow.verify(Date.now());
          } catch {
            runtime.offlineWindow.blocked.value = "Cannot verify workstation storage.";
          }
        }
        if (request) {
          setFailed("");
          try {
            sessionStorage.removeItem(key);
          } catch {
            /*storage unavailable*/
          }
        }
        if (submitted) return next.ticket;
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
        return next.ticket;
      } catch {
        if (request) {
          try {
            sessionStorage.setItem(key, symptom ?? "Other");
            setFailed("Saved on this device only.");
          } catch {
            setFailed("Help not confirmed.");
          }
        }
      } finally {
        if (request) setSending(false);
      }
    },
    [attempt, runtime, key, submitted],
  );
  useEffect(() => {
    if (submitted) return;
    const poll = () => void contact();
    poll();
    const timer = setInterval(poll, 5000);
    window.addEventListener("online", poll);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", poll);
    };
  }, [attempt, contact, submitted]);
  const thread = (
    <SupportHelp
      quick={submitted ? undefined : { busy: sending, send: () => void contact(true) }}
      actor={attempt}
      live={signal?.ticket}
      contact={contact}
    />
  );
  if (submitted) return thread;
  const controls = (
    <>
      {thread}
      <span role="status">
        {failed
          ? failed + " Reconnect and retry or alert the room supervisor."
          : sending
            ? "Sending…"
            : signal?.help
              ? "Help · " + signal.help
              : ""}
      </span>
      {signal?.ticket && (
        <span role="status">
          {signal.ticket.team} ·{" "}
          {signal.ticket.messages.at(-1)?.kind === "Reply" ? "New reply" : "Received"}
        </span>
      )}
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
