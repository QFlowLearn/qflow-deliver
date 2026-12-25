import { useState, useEffect } from "preact/hooks";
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
  if (!manifest || !session) return null;
  const deadline = session.timing?.softCloseAt ?? session.timing?.expiresAt;
  const { confirmed, pending, receipt, review } = r.recoverySummary.value;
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
      <div role="status">
        {!online && <p>Offline · Keep this tab open. Exam time still applies. {ready}</p>}
        {(!online || review.length > 0) && deadline && (
          <p>Deadline · {new Date(deadline).toLocaleString()}</p>
        )}
        {pending.length > 0 && (
          <p data-testid="local-questions">
            Saved on this device · Questions {numbers(pending)} awaiting confirmation
          </p>
        )}
        {review.length > 0 && (
          <p>Received after close · Questions {numbers(review)} require staff review.</p>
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
        {online && (
          <p>{ahead.length ? ready : "Only the current question is available offline."}</p>
        )}
        <p>
          Reconnect here to sync. Restart requires a connection and the same browser profile. A
          replacement can recover only confirmed work. Offline navigation is limited to loaded,
          self-contained choice and text questions. Stages, timed sections, media and adaptive
          questions require a connection.
        </p>
        <p>Help reference · {manifest.attemptId.slice(-8)}</p>
      </details>
    </aside>
  );
}
