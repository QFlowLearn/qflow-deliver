import { useState } from "preact/hooks";
import "./support.css";

const drills = {
  Student: [
    [
      "Your practice answer is saved, but help says ‘Saved on this device only’.",
      "Reconnect and send again",
      "Wait for the agent",
    ],
    [
      "What confirms the desk received the request?",
      "Received with a case number",
      "The answer save indicator",
    ],
  ],
  Instructor: [
    [
      "A student cannot start. Which record should you check first?",
      "Enrollment and published sitting",
      "Exam responses",
    ],
    [
      "The student is assigned tomorrow. What should you do?",
      "Refer the placement to the registrar",
      "Extend today’s exam",
    ],
  ],
  Supervisor: [
    [
      "Four students in B12 report a lost connection. What should you check first?",
      "Room connectivity and last confirmed saves",
      "The students’ answers",
    ],
    [
      "The network is back. One device is still failing.",
      "Keep that case open and request an authorized transfer",
      "Close every case",
    ],
    [
      "How do you verify the replacement?",
      "Check the intervention record and resumed session",
      "Assume a support reply transferred the device",
    ],
  ],
  "Support agent": [
    [
      "Four students from one room report a connection loss.",
      "Link their cases to a room incident",
      "Share all four names in a reply",
    ],
    [
      "The shift ends with one unresolved device issue.",
      "Hand off the case with private context",
      "Resolve the case to clear the queue",
    ],
  ],
};
export function SupportPractice() {
  const [role, select] = useState<keyof typeof drills>("Student");
  const [step, advance] = useState(-1);
  const [start, begin] = useState(0);
  const [help, mark] = useState<number[]>([]);
  const [receipt, finish] = useState("");
  const items = drills[role],
    question = items[step];
  function answer(right: boolean) {
    if (!right) {
      mark([...new Set([...help, step + 1])]);
      return;
    }
    if (step + 1 === items.length) {
      const at = Date.now();
      finish(
        role +
          " · " +
          new Date(at).toLocaleString() +
          " · " +
          Math.ceil((at - start) / 1000) +
          " seconds · Guidance used: " +
          (help.join(", ") || "none"),
      );
    }
    advance(step + 1);
  }
  return (
    <section class="support-drill">
      <h2>Exam-day practice</h2>
      {!question ? (
        <>
          <p role="status">
            {receipt || "Try a simulated sitting. No grades or alerts are created."}
          </p>
          <div class="card-actions">
            <label>
              Role{" "}
              <select
                value={role}
                onChange={(e) => select(e.currentTarget.value as keyof typeof drills)}
              >
                {Object.keys(drills).map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              class="secondary-action"
              onClick={() => {
                begin(Date.now());
                mark([]);
                finish("");
                advance(0);
              }}
            >
              Start practice
            </button>
            {receipt && (
              <a
                download="support-practice.txt"
                href={
                  "data:text/plain;charset=utf-8," +
                  encodeURIComponent("Practice completed · " + receipt)
                }
              >
                Save completion
              </a>
            )}
          </div>
        </>
      ) : (
        <>
          <p aria-live="polite">
            Practice room B12 · {step + 1} of {items.length}
          </p>
          <strong>{question[0]}</strong>
          {[step % 2 === 1, step % 2 !== 1].map((ok) => (
            <button
              type="button"
              class="secondary-action"
              key={String(ok)}
              onClick={() => answer(ok)}
            >
              {question[ok ? 1 : 2]}
            </button>
          ))}
          {help.includes(step + 1) && <p role="status">Try again. {question[1]}.</p>}
          <button type="button" class="text-action" onClick={() => advance(-1)}>
            End practice
          </button>
        </>
      )}
    </section>
  );
}
