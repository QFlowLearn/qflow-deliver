import "./session/exam-tools.css";
import { useState } from "preact/hooks";
import { examTools, toolSummary, type Toolkit, type ExamTools } from "@harbor/attempt-protocol";

export function ToolSettings({
  policy,
  sections,
  update,
  navigation,
}: {
  policy: Toolkit;
  sections: string[];
  update: (value: Toolkit) => void;
  navigation: string;
}) {
  const [section, choose] = useState("");
  const tools = examTools(policy, section);
  const current = policy.sections.find((s) => s.id === section)?.settings ?? {};
  function change(key: keyof ExamTools, value: ExamTools[keyof ExamTools] | undefined) {
    if (!section) return update({ ...policy, exam: { ...policy.exam, [key]: value } });
    const settings = { ...current, [key]: value };
    if (value === undefined) delete settings[key];
    const rows = policy.sections.filter((s) => s.id !== section);
    if (Object.keys(settings).length) rows.push({ id: section, settings });
    update({ ...policy, sections: rows });
  }
  const sheet = tools.reference;
  const ownSheet = !section || !!current.reference;
  return (
    <details class="editor-section editor-section--collapsed">
      <summary class="advanced-summary">
        <span class="advanced-summary-copy">
          <strong>Exam tools</strong>
          <span>
            {toolSummary(policy.exam)}
            {policy.sections.length ? " · " + policy.sections.length + " section overrides" : ""}
          </span>
        </span>
      </summary>
      {sections.length > 0 && (
        <label class="field">
          Applies to
          <select value={section} onChange={(e) => choose(e.currentTarget.value)}>
            <option value="">Whole exam</option>
            {sections.map((id) => (
              <option key={id} value={id}>
                {id}
                {policy.sections.some((s) => s.id === id) ? " · Custom" : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      <div class="tool-settings">
        {(
          [
            ["flags", "Flags"],
            ["eliminate", "Cross out choices"],
            ["highlight", "Highlight text"],
            ["scratch", "Private notes"],
            ["calculator", "Calculator"],
            ["timer", "Countdown"],
            ["reference", "Reference sheet"],
          ] as const
        ).map(([key, label]) => {
          const options =
            key === "calculator"
              ? ["None", "Basic"]
              : key === "timer"
                ? ["Visible", "Allow hiding"]
                : key === "reference"
                  ? ["None", "Plain text"]
                  : ["Off", "On"];
          const active = (v: ExamTools) =>
            Number(
              key === "calculator"
                ? v[key] === "basic"
                : key === "timer"
                  ? v[key] === "optional"
                  : !!v[key],
            );
          return (
            <label class="field" key={key}>
              {label}
              <select
                value={section && current[key] === undefined ? "" : String(active(tools))}
                onChange={(e) => {
                  const v = e.currentTarget.value,
                    on = v === "1";
                  change(
                    key,
                    v === ""
                      ? undefined
                      : key === "calculator"
                        ? on
                          ? "basic"
                          : "none"
                        : key === "timer"
                          ? on
                            ? "optional"
                            : "visible"
                          : key === "reference"
                            ? on
                              ? { title: "", version: "", text: "" }
                              : null
                            : on,
                  );
                }}
              >
                {section && <option value="">Inherit · {options[active(policy.exam)]}</option>}
                {options.map((s, i) => (
                  <option value={i} key={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          );
        })}
      </div>
      {sheet && ownSheet && (
        <>
          {(["title", "version", "text"] as const).map((k) => (
            <label class="field" key={k}>
              {k === "title"
                ? "Sheet title"
                : k === "version"
                  ? "Revision"
                  : "Text in reading order"}
              {k === "text" ? (
                <textarea
                  rows={5}
                  required
                  maxLength={8000}
                  value={sheet.text}
                  onInput={(e) => change("reference", { ...sheet, text: e.currentTarget.value })}
                />
              ) : (
                <input
                  required
                  maxLength={k === "version" ? 40 : 100}
                  value={sheet[k]}
                  onInput={(e) => change("reference", { ...sheet, [k]: e.currentTarget.value })}
                />
              )}
            </label>
          ))}
        </>
      )}
      <p>
        {navigation === "linear" ? "No return" : "Free navigation within unlocked stages"} ·{" "}
        {toolSummary(tools)} {sheet && " · " + sheet.title + " " + sheet.version}
      </p>
    </details>
  );
}
