import { useRef, useState } from "preact/hooks";
import { studentSupport } from "@/lib/runtime-session";
import { symptoms, urgencies, type StudentTicket } from "@harbor/attempt-protocol";
import "./support.css";

export function Receipt({ ticket: t }: { ticket: StudentTicket }) {
  const last = t.messages.filter((m) => m.kind === "Reply").at(-1);
  return (
    <div class="support-receipt">
      <strong>Received · {t.id}</strong>
      <p>
        {t.team} · {new Date(t.updated).toLocaleString()}
      </p>
      <p>
        {t.resolved
          ? "Closed"
          : (last?.detail ??
            "Waiting for staff. Keep this window open or contact your room supervisor.")}
      </p>
      <details>
        <summary>Conversation</summary>
        {t.messages.map((m, i) => (
          <p key={i}>
            {new Date(m.at).toLocaleTimeString()} · {m.kind} · {m.detail}
          </p>
        ))}
      </details>
    </div>
  );
}
export function SupportHelp({
  assignment,
  practice,
  actor,
  live,
  contact,
  quick,
}: {
  assignment?: string;
  practice?: string;
  actor: string;
  live?: StudentTicket;
  quick?: { send: () => void; busy: boolean };
  contact?: (send: boolean, symptom: string) => Promise<StudentTicket | undefined>;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const key = "desk:" + actor + ":" + (assignment ?? practice ?? "general");
  const [ticket, set] = useState<StudentTicket>();
  const [issue, choose] = useState<string>(() => {
    try {
      return (
        sessionStorage.getItem(key) ??
        (practice
          ? "Device check"
          : quick
            ? "Connection lost"
            : contact
              ? "Submission"
              : "Cannot start")
      );
    } catch {
      return "Cannot start";
    }
  });
  const [urgency, prioritize] = useState<string>("Blocked start");
  const [status, announce] = useState("");
  const [busy, wait] = useState(false);
  function run(send: boolean) {
    perform(send).catch((e) => announce(String(e)));
  }
  async function perform(send: boolean) {
    wait(true);
    announce(send ? "Sending…" : "Checking…");
    try {
      const receipt = contact
        ? await contact(send, issue)
        : (await studentSupport({ assignment, practice, send, symptom: issue, urgency })).ticket;
      if (send && !receipt) throw Error();
      set(receipt);
      if (send) {
        try {
          sessionStorage.removeItem(key);
        } catch {
          /* storage disabled */
        }
      }
      announce(send ? "Request received · " + receipt?.id : "");
    } catch {
      let saved = false;
      if (send)
        try {
          sessionStorage.setItem(key, issue);
          saved = true;
        } catch {
          /* storage disabled */
        }
      announce(
        (saved
          ? "Saved on this device only. Reconnect and send again."
          : "No confirmation. Try again.") + " If blocked, signal your room supervisor.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <button
        type="button"
        class="text-action session-utility-action"
        aria-disabled={quick?.busy}
        onClick={() => {
          if (quick?.busy) return;
          if (quick && !live) {
            quick.send();
            return;
          }
          modal.current?.showModal();
          run(false);
        }}
      >
        {live
          ? "Case " + live.id
          : quick
            ? "Request help"
            : assignment || practice || contact
              ? "Get help"
              : "Missing an exam?"}
      </button>
      <dialog aria-label="Exam help" ref={modal} class="readiness support-help">
        <div class="card-actions">
          <h2>Exam help</h2>
          <button type="button" class="secondary-action" onClick={() => modal.current?.close()}>
            Close
          </button>
        </div>
        <div role="status">{status}</div>
        {(live ?? ticket) && <Receipt ticket={(live ?? ticket)!} />}
        <label class="field">
          Problem
          <select value={issue} onChange={(e) => choose(e.currentTarget.value)}>
            {symptoms.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        {!contact && (
          <label class="field">
            Urgency
            <select value={urgency} onChange={(e) => prioritize(e.currentTarget.value)}>
              {urgencies.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        )}
        <div class="card-actions">
          <button type="button" class="primary-action" disabled={busy} onClick={() => run(true)}>
            Send request
          </button>
          <button type="button" class="secondary-action" disabled={busy} onClick={() => run(false)}>
            Refresh
          </button>
        </div>
      </dialog>
    </>
  );
}
