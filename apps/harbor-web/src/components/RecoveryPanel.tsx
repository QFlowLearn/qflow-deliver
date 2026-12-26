import { useState, useEffect, useRef } from "preact/hooks";
import { useHarborRuntime } from "@/lib/harbor-runtime";

export function RecoveryPanel() {
  const r = useHarborRuntime();
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  const manifest = r.runtimeManifest.value;
  const session = r.bootstrappedSession.value?.payload.session;
  const { confirmed, pending, receipt, review } = r.recoverySummary.value;
  const timing = r.deliveryTiming.value;
  const deadline = timing.softCloseAt ?? timing.expiresAt;
  const previous = useRef(deadline);
  const [revision, revise] = useState("");
  useEffect(() => {
    if (previous.current && deadline && previous.current !== deadline)
      revise("Revised exam deadline · " + new Date(deadline).toLocaleString());
    if (!deadline) revise("");
    previous.current = deadline;
  }, [deadline]);
  const interrupted = useRef(!online);
  const waiting = useRef<string[]>([]);
  const [connection, announce] = useState("");
  useEffect(() => {
    if (!online) {
      interrupted.current = true;
      announce("Offline. Exam time still applies. Keep this tab open.");
    }
    if (pending.length) waiting.current = pending;
    if (online && interrupted.current) {
      if (pending.length) announce("Reconnected. Waiting for server confirmation.");
      else {
        const saved =
          waiting.current.length > 0 &&
          waiting.current.every((id) => confirmed.includes(id) && !review.includes(id));
        announce(saved ? "Reconnected. Server confirmed your saved answers." : "Reconnected.");
        interrupted.current = false;
        waiting.current = [];
      }
    }
  }, [online, pending, confirmed, review]);
  if (!manifest || !session) return null;
  const permit = r.bootstrappedSession.value?.payload.continuation;
  const pack = r.offlineWindow;
  const full = !!pack.complete.value;
  const numbers = (ids: string[]) =>
    manifest.itemOrder.flatMap((id, i) => (ids.includes(id) ? [i + 1] : [])).join(", ");
  const ahead = manifest.itemOrder
    .slice(manifest.itemOrder.indexOf(r.currentItemId.value ?? "") + 1)
    .filter((id) => r.offlineWindow.items.value[id]);
  const ready = ahead.length
    ? "Available offline with Next · " + numbers(ahead)
    : "Reconnect before moving to another question.";
  return (
    <aside aria-label="Save and recovery" style={{ fontSize: "0.9rem", overflowWrap: "anywhere" }}>
      {permit && (
        <div class="continuation-panel">
          {pack.blocked.value ? (
            <p role="alert">
              {pack.blocked.value} {permit.recovery}
            </p>
          ) : full ? (
            <strong role="status">
              {import.meta.env.DEV ? "Rehearsal · " : ""}Prepared on this device ·{" "}
              {manifest.itemOrder.length} questions · {permit.minutes} min maximum offline
            </strong>
          ) : (
            online && (
              <button
                type="button"
                class="secondary-action"
                disabled={
                  pack.busy.value ||
                  r.storageFailure.value ||
                  r.submissionState.value.status !== "none"
                }
                onClick={() => void pack.download(manifest, permit, r.currentClientSessionId.value)}
              >
                Prepare for offline use
              </button>
            )
          )}
          {pack.notice.value && <p role="status">{pack.notice.value}</p>}
          {r.submissionState.value.status === "pending" && (
            <p role="status">
              Finished on this device · Local reference {manifest.attemptId.slice(-12)}. Reconnect
              for a submission receipt.
            </p>
          )}
          {!online && <p>{permit.recovery}</p>}
        </div>
      )}
      <div class="visually-hidden" role="status" aria-atomic="true" data-testid="connection-update">
        {connection}
      </div>
      <div role="status" aria-atomic="true">
        {revision}
      </div>
      <div>
        {!online && (
          <p>
            Offline · Exam time still applies.{" "}
            {full
              ? pack.blocked.value
                ? ""
                : "Prepared questions available."
              : "Keep this tab open. " + ready}
          </p>
        )}
        {(!online || review.length > 0) && deadline && (
          <p>Deadline · {new Date(deadline).toLocaleString()}</p>
        )}
        {pending.length > 0 && (
          <p role="status" data-testid="local-questions">
            Saved on this device · Questions {numbers(pending)} awaiting confirmation
          </p>
        )}
        {review.length > 0 && (
          <p role="alert">
            Received after close · Questions {numbers(review)} require staff review.
          </p>
        )}
      </div>
      {r.storageFailure.value && (
        <p role="alert">
          Recovery storage unavailable. Keep this tab open. Restart may lose work. Contact exam
          staff.
        </p>
      )}
      {session.transferredAt && (
        <p>
          Workstation changed. Only server-confirmed work could be restored. Check your answers and
          report missing work.
        </p>
      )}
      <details>
        <summary>Save and recovery</summary>
        {deadline && (
          <p>
            Exam deadline · <time dateTime={deadline}>{new Date(deadline).toLocaleString()}</time>
          </p>
        )}
        {confirmed.length > 0 && <p>Server checkpoints · Questions {numbers(confirmed)}</p>}
        <p>Last confirmed save · {receipt || "No receipt yet"}</p>
        {online && !full && (
          <p>{ahead.length ? ready : "Only the current question is available offline."}</p>
        )}
        {full ? (
          <p>
            Reopen /session in this browser profile after a restart. Reconnect before the deadline.
            Keep this device until your receipt arrives.
          </p>
        ) : (
          <p>
            Reconnect here to sync. Restart requires a connection and the same browser profile. A
            replacement can recover only confirmed work. Offline navigation is limited to loaded,
            self-contained choice and text questions. Stages, timed sections, media and adaptive
            questions require a connection.
          </p>
        )}
        <p>Help reference · {manifest.attemptId.slice(-8)}</p>
      </details>
    </aside>
  );
}
