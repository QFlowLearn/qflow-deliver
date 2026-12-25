import type { StudentSitting } from "@harbor/attempt-protocol";
import { useHarborRuntime } from "@/lib/harbor-runtime";
import { useEffect, useState } from "preact/hooks";
import { proctorEntry, checkIn } from "@/lib/runtime-session";

export function openProvider(data: { url: string; token: string }, review = false) {
  const form = document.createElement("form");
  form.method = "POST";
  form.action = data.url;
  if (review) {
    form.target = "_blank";
    form.rel = "noopener noreferrer";
  }
  const input = document.createElement("input");
  input.type = "hidden";
  input.name = "token";
  input.value = data.token;
  form.append(input);
  document.body.append(form);
  form.submit();
  form.remove();
}
export function ProctorEntry({ checkin }: { checkin: string }) {
  const runtime = useHarborRuntime();
  const [seat, setSeat] = useState<Awaited<ReturnType<typeof proctorEntry>>>();
  const [error, setError] = useState("");
  useEffect(() => {
    proctorEntry(checkin)
      .then(setSeat)
      .catch(() =>
        setError(
          "Return to your exam in the original browser and allow provider cookies. Contact your exam office if check-in remains unavailable.",
        ),
      );
  }, [checkin]);
  return (
    <main class="assessment-card">
      {seat ? (
        <>
          <h1>{seat.room}</h1>
          <p>Support · {seat.support}</p>
          <button
            type="button"
            class="primary-action"
            disabled={runtime.loading.value || runtime.deliveryBusy.value}
            onClick={() => void runtime.launchStudentAssignment(seat.id)}
          >
            Verify admission and enter
          </button>
          {runtime.errorMessage.value.includes("another workstation") && (
            <p>
              Replacement workstation code <code>{runtime.currentClientSessionId.value}</code>
            </p>
          )}
        </>
      ) : (
        !error && <p role="status">Checking your sitting…</p>
      )}
      <p role="alert">{error || runtime.errorMessage.value}</p>
    </main>
  );
}
export function ProctorCheck({
  id,
  info,
  disabled,
}: {
  id: string;
  info: NonNullable<StudentSitting["proctor"]>;
  disabled: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState("");

  async function start() {
    setBusy(true);
    try {
      const result = await checkIn(id);
      if (result.form) openProvider(result.form);
      setState(result.state);
    } catch {
      setState("Could not open check-in. Contact exam staff.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div class="proctor-check">
      <strong>Constructor Proctor</strong>
      <p>
        Use desktop Chrome or Edge with a camera, microphone, screen sharing and photo ID.{" "}
        {info.notice} {info.retention}
      </p>
      <p>Support · {info.support}</p>
      <p>Accessible alternative · {info.alternative}</p>
      <p>If disconnected · {info.continuity}</p>
      {state && <p role="status">{state}</p>}
      <button
        class="primary-action"
        type="button"
        disabled={disabled || busy}
        onClick={() => void start()}
      >
        {busy ? "Connecting…" : "Start remote check-in"}
      </button>
    </div>
  );
}
