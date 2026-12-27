import type { Activity, Checklist } from "@harbor/attempt-protocol";
import { useEffect, useState } from "preact/hooks";
import "../follow-up.css";
import { advisingRequest } from "@/lib/runtime-session";
import type { TaskDetail } from "@harbor/attempt-protocol";
export function Instructions({ task: t }: { task: Omit<Activity, "criteria" | "days"> }) {
  return (
    <>
      <p>{t.why}</p>
      <p>{t.action}</p>
      <p>
        {/^https:\/\//i.test(t.resource) ? (
          <a href={t.resource} rel="noreferrer" target="_blank">
            {t.resource}
          </a>
        ) : (
          t.resource
        )}
      </p>
      <p>
        Verifier · {t.verifier} · Contact {t.contact}
      </p>
      <p>{t.retry}</p>
    </>
  );
}
export function StudentChecklist({ tasks, title }: { tasks: Checklist[]; title: string }) {
  const [fresh, update] = useState(tasks);
  useEffect(() => update(tasks), [tasks]);
  const [error, fail] = useState("");
  async function print() {
    try {
      const data = await Promise.all(
        tasks.map((t) => advisingRequest<TaskDetail>({ action: "print", id: t.release })),
      );
      update(data.map((t) => t.instructions));
      fail("");
      requestAnimationFrame(() => window.print());
    } catch {
      fail("Could not refresh this copy. Reopen your results to check access.");
    }
  }
  return (
    <section class="student-follow">
      <h2>{title} · Follow-up</h2>
      {error && <p role="alert">{error}</p>}
      <button type="button" class="secondary-action" onClick={() => void print()}>
        Print or save PDF
      </button>
      <p>Browser PDFs may lose headings and links. Use this page for screen reader access.</p>
      {fresh.map((t) => (
        <TaskCopy key={t.release} t={t} />
      ))}
    </section>
  );
}
export function TaskCopy({ t }: { t: Checklist }) {
  return (
    <article key={t.title + t.history[0].at}>
      <h3>{t.title}</h3>
      <strong class="task-state">{t.status}</strong>
      {t.reasons?.length ? <p>{t.reasons.join(" · ")}</p> : null}
      {t.due && (
        <p class="task-date">
          Due by end of day {new Date(t.due + "T00:00:00").toLocaleDateString()} · {t.zone}
        </p>
      )}
      {t.status === "Withdrawn" || t.status === "Waived" ? (
        <p>No further work required.</p>
      ) : (
        <Instructions task={t} />
      )}
      {t.attempts?.map((a) => (
        <p key={a.at}>
          Check · {new Date(a.at).toLocaleString()} · {a.state} {a.score}
        </p>
      ))}
      <ol class="task-history">
        {t.history.map((h) => (
          <li key={h.edition}>
            Edition {h.edition} · {new Date(h.at).toLocaleString()} · {h.status}{" "}
            {h.due && h.due !== t.due && " · Due " + h.due} {h.scores?.join(" · ")}{" "}
            {h.check && "Check · " + h.check} {h.next}
          </li>
        ))}
      </ol>
    </article>
  );
}
