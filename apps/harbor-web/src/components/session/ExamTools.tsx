import { useEffect, useRef, useState } from "preact/hooks";
import type { ExamTools as Settings } from "@harbor/attempt-protocol";
import { useHarborRuntime } from "@/lib/harbor-runtime";
import { CalculatorPanel, type SessionRendererShellProps } from "./SessionRendererShell";
import { questionText, type Mark, type Work } from "./private-work";
import "./exam-tools.css";

export function ExamTools({
  work,
  save,
  tools,
  shell,
}: {
  work: Work;
  save: (w: Work) => void;
  tools: Settings;
  shell: SessionRendererShellProps;
}) {
  const runtime = useHarborRuntime();
  const host = runtime.rendererHost.value;
  const choices = tools.eliminate ? (host?.choiceTools?.() ?? []) : [];
  const [undo, remember] = useState<Pick<Work, "marks" | "crossed">>();
  const [notice, say] = useState("");
  const [open, toggle] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const selection = useRef<Mark>();
  const calculator = tools.calculator === "basic" || shell.calculator.visible.value;
  const notes = tools.scratch || shell.notesAvailable.value;
  const sheet = tools.reference;
  const highlight = tools.highlight && "highlights" in CSS;
  const root = document.querySelector("harbor-qti-renderer-host .renderer-canvas");
  const content = highlight && root ? questionText(root) : null;
  const masked = shell.answerMask.active.value;
  const available =
    (!masked && (tools.highlight || choices.length > 0)) || notes || calculator || sheet;
  const { left, right, operator } = shell.calculator;
  useEffect(() => () => resetCalculator(left, right, operator), [left, right, operator]);
  useEffect(() => {
    if (!content) return;
    function read() {
      const s = document.getSelection();
      if (s?.rangeCount && !s.isCollapsed) selection.current = content?.selected(s.getRangeAt(0));
    }
    document.addEventListener("selectionchange", read);
    CSS.highlights.set("exam-mark", new Highlight(...work.marks.flatMap(content.range)));
    return () => {
      document.removeEventListener("selectionchange", read);
      CSS.highlights.delete("exam-mark");
    };
  });
  useEffect(() => {
    for (const c of choices) c.element.toggleAttribute("data-crossed", work.crossed.includes(c.id));
    return () => {
      for (const c of choices) c.element.removeAttribute("data-crossed");
    };
  });
  function change(changes: Partial<Work>, message: string) {
    remember({ marks: work.marks, crossed: work.crossed });
    save({ ...work, ...changes });
    say(message);
  }
  function mark(m?: Mark) {
    if (!m || !content?.range(m).length) {
      say("Select text in this question first.");
      return;
    }
    change({ marks: [...work.marks, m] }, "Highlighted for this question.");
    selection.current = undefined;
  }
  function close() {
    toggle(false);
    button.current?.focus();
  }
  if (!tools.flags && !available) return null;
  return (
    <section
      class="exam-tools"
      aria-label="Question tools"
      onKeyDown={(e) => {
        if (open && e.key === "Escape") {
          e.stopPropagation();
          e.preventDefault();
          close();
        }
      }}
    >
      <div class="exam-actions">
        {tools.flags && (
          <button
            type="button"
            class="session-utility-action"
            aria-pressed={work.flag}
            onClick={() => {
              save({ ...work, flag: !work.flag });
              say(work.flag ? "Flag removed." : "Question flagged.");
            }}
          >
            {work.flag ? "Flagged" : "Flag"}
          </button>
        )}
        {available && (
          <button
            type="button"
            class="session-utility-action"
            ref={button}
            aria-expanded={open}
            onClick={() => toggle(!open)}
          >
            Tools
          </button>
        )}
        {work.crossed.length > 0 && <span>{work.crossed.length} crossed out</span>}
        {work.note && <span>Note saved in tab</span>}
      </div>
      <span role="status" class="tool-notice">
        {notice}
      </span>
      {open && (
        <div class="tool-body">
          {choices.length > 0 && !masked && (
            <details class="tool-panel">
              <summary>Cross out choices</summary>
              <p>Crossing out a choice keeps your selected answer.</p>
              <div class="exam-actions">
                {choices.map((c, i) => {
                  const on = work.crossed.includes(c.id);
                  return (
                    <button
                      type="button"
                      class="secondary-action"
                      key={c.id}
                      aria-pressed={on}
                      onClick={() =>
                        change(
                          {
                            crossed: on
                              ? work.crossed.filter((v) => v !== c.id)
                              : [...work.crossed, c.id],
                          },
                          (on ? "Restored" : "Crossed out") +
                            " choice " +
                            (i + 1) +
                            ". Answer unchanged.",
                        )
                      }
                    >
                      {on ? "Restore" : "Cross out"} {i + 1}
                      {c.label && " · " + c.label}
                    </button>
                  );
                })}
              </div>
            </details>
          )}
          {tools.highlight &&
            !masked &&
            (content ? (
              <div class="exam-actions">
                <button
                  type="button"
                  class="secondary-action"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => mark(selection.current)}
                >
                  Highlight selection
                </button>
                <select
                  aria-label="Highlight sentence"
                  value=""
                  onChange={(e) => {
                    const [start, end] = e.currentTarget.value.split(",").map(Number);
                    if (start !== undefined && end !== undefined) mark({ start, end });
                    e.currentTarget.value = "";
                  }}
                >
                  <option value="">Highlight sentence</option>
                  {Array.from(content.text.matchAll(/[^.!?\n]+[.!?]*/g))
                    .filter((m) => m[0].trim())
                    .map((m) => (
                      <option value={m.index + "," + (m.index + m[0].length)} key={m.index}>
                        {m[0].trim()}
                      </option>
                    ))}
                </select>
              </div>
            ) : (
              <p>Highlighting requires a browser with text highlight support.</p>
            ))}
          {(undo || work.marks.length > 0 || work.crossed.length > 0) && (
            <div class="exam-actions">
              <button
                class="session-utility-action"
                type="button"
                disabled={!undo}
                onClick={() => {
                  save({ ...work, ...undo });
                  remember(undefined);
                  say("Last mark undone.");
                }}
              >
                Undo mark
              </button>
              <button
                type="button"
                class="session-utility-action"
                onClick={() =>
                  change(
                    { marks: [], crossed: [] },
                    "Highlights and cross-outs cleared. Answer unchanged.",
                  )
                }
              >
                Clear question marks
              </button>
            </div>
          )}
          {notes && (
            <label class="field">
              Private notes for this question
              <textarea
                rows={3}
                maxLength={2000}
                spellcheck={false}
                autoComplete="off"
                value={work.note}
                onInput={(e) => save({ ...work, note: e.currentTarget.value })}
              />
            </label>
          )}
          {calculator && <CalculatorPanel {...shell.calculator} />}
          {sheet && (
            <details class="tool-panel">
              <summary>
                {sheet.title} · {sheet.version}
              </summary>
              <p class="tool-sheet">{sheet.text}</p>
            </details>
          )}
          <p>
            Marks and notes stay with this question in this tab until submission. They do not
            transfer or count toward your score.
          </p>
          <button class="session-utility-action" type="button" onClick={close}>
            Close tools
          </button>
        </div>
      )}
    </section>
  );
}

function resetCalculator(
  left: { value: number },
  right: { value: number },
  operator: { value: string },
) {
  left.value = right.value = 0;
  operator.value = "+";
}
