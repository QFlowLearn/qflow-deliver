import type { Activity, Checklist } from "@harbor/attempt-protocol";
import { useState } from "preact/hooks";
import "../follow-up.css";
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
  const [asOf] = useState(() => new Date().toLocaleString());
  return (
    <section class="student-follow">
      <h2>{title} · Follow-up</h2>
      <p>Copy as of {asOf}</p>
      <button type="button" class="secondary-action" onClick={() => window.print()}>
        Print or save PDF
      </button>
      <p>Browser PDFs may lose headings and links. Use this page for screen reader access.</p>
      {tasks.map((t) => (
        <article key={t.title + t.history[0].at}>
          <h3>{t.title}</h3>
          <strong>{t.status}</strong>
          {t.due && (
            <p>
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
          <ol>
            {t.history.map((h) => (
              <li key={h.edition}>
                Edition {h.edition} · {new Date(h.at).toLocaleString()} · {h.status}{" "}
                {h.scores?.join(" · ")} {h.check && "Check · " + h.check} {h.next}
              </li>
            ))}
          </ol>
        </article>
      ))}
    </section>
  );
}
