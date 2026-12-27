import { useState } from "preact/hooks";
import type { ReleasedTask, TaskDetail } from "@harbor/attempt-protocol";
import { advisingRequest } from "@/lib/runtime-session";
import { useHarborRuntime } from "@/lib/harbor-runtime";
import { TaskCopy } from "./session/StudentChecklist";

export function MyFollowUp({ tasks, refresh }: { tasks: ReleasedTask[]; refresh: () => void }) {
  const [selected, select] = useState<number>();
  const [detail, show] = useState<TaskDetail>();
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const { studentAssignments } = useHarborRuntime();
  async function read(id: number, action = "detail") {
    if (busy) return;
    if (action === "detail" && selected === id) {
      select(undefined);
      show(undefined);
      return;
    }
    if (action === "detail") show(undefined);
    select(id);
    fail("");
    wait(true);
    try {
      const result = await advisingRequest<TaskDetail>({ action, id, message: detail?.message });
      show(result);
      if (action === "print") requestAnimationFrame(() => window.print());
    } catch {
      show(undefined);
      fail("Unable to open this activity. Refresh your list.");
    } finally {
      wait(false);
    }
  }
  if (!tasks.length) return null;
  return (
    <section class="my-follow" aria-label="My follow-up">
      <header>
        <h2>My follow-up</h2>
        <button
          class="secondary-action"
          type="button"
          disabled={busy}
          onClick={() => {
            show(undefined);
            select(undefined);
            refresh();
          }}
        >
          Refresh
        </button>
      </header>
      {(["Open", "Paused", "Past"] as const).map((group) => {
        const items = tasks
          .map((t) => (t.id === detail?.id ? detail : t))
          .filter((t) => t.group === group);
        if (!items.length) return null;
        return (
          <section key={group}>
            <h3>{group}</h3>
            {items.map((t) => {
              const current = detail?.id === t.id ? detail : undefined;
              return (
                <div key={t.id}>
                  <button
                    type="button"
                    class="follow-toggle"
                    aria-expanded={selected === t.id}
                    aria-disabled={busy}
                    onClick={() => void read(t.id)}
                  >
                    <span>
                      <strong>{t.title}</strong> · {t.course}
                    </span>
                    <span>
                      {t.group === "Open" && t.status !== "Open" && t.status + " · "}
                      {t.status === "Deferred" && t.due && "Deferred · "}
                      {t.due
                        ? (t.overdue ? "Overdue · " : "Due ") + t.due + " · " + t.zone
                        : t.status}
                    </span>
                  </button>
                  {selected === t.id && error && <p role="alert">{error}</p>}
                  {current && (
                    <div class="student-follow follow-copy">
                      <h2>{t.course}</h2>
                      <TaskCopy t={current.instructions} />
                      <div class="card-actions">
                        {current.checkAssignment &&
                          studentAssignments.value.some(
                            (a) => a.assignmentId === current.checkAssignment && a.canLaunch,
                          ) && (
                            <a href={"#reassessment-" + current.checkAssignment}>
                              Go to reassessment
                            </a>
                          )}
                        {current.acknowledged ? (
                          <p role="status">
                            Acknowledged {new Date(current.acknowledged).toLocaleDateString()}
                          </p>
                        ) : (
                          group === "Open" && (
                            <button
                              type="button"
                              class="primary-action"
                              disabled={busy}
                              onClick={() => void read(t.id, "acknowledgeTask")}
                            >
                              Acknowledge instructions
                            </button>
                          )
                        )}
                        <button
                          type="button"
                          class="secondary-action"
                          disabled={busy}
                          onClick={() => void read(t.id, "print")}
                        >
                          Print or save PDF
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        );
      })}
    </section>
  );
}
