import { useState, useEffect } from "preact/hooks";
import { teamDashboard } from "@/lib/runtime-session";
import type { TeamDashboard, TeamMember, TeamReport } from "@harbor/attempt-protocol";
import "./team-readiness.css";

function download(report: TeamReport) {
  const matrix = [
    [
      "Learner",
      "Team",
      "Individual",
      "Individual possible",
      "Team score",
      "Team possible",
      "Combined %",
      "Status",
      "Reason",
    ],
    ...report.grades.map((g) => [
      g.learner,
      g.team,
      g.privateScore,
      g.privateMax,
      g.shared,
      g.sharedMax,
      g.combined,
      g.status,
      g.reason,
    ]),
  ];
  const csv = matrix
    .map((row) =>
      row
        .map(
          (v) =>
            '"' +
            String(v ?? "")
              .replace(/^(?=\s*[=+@-])/, "'")
              .replaceAll('"', '""') +
            '"',
        )
        .join(","),
    )
    .join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "team-grades.csv";
  link.click();
  URL.revokeObjectURL(url);
}
function Grades({ report, view }: { report: TeamReport; view: TeamDashboard }) {
  return (
    <div class="team-table">
      <table>
        <thead>
          <tr>
            <th>Student</th>
            <th>Team</th>
            <th>Individual</th>
            <th>Team grade</th>
            {view.rules.individual !== null && <th>Combined</th>}
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {report.grades.map((g) => (
            <tr key={g.learner}>
              <th>{view.members.find((m) => m.learner === g.learner)?.name ?? g.learner}</th>
              <td>{g.team}</td>
              <td>{g.privateScore === null ? "—" : g.privateScore + " / " + g.privateMax}</td>
              <td>{g.shared === null ? "—" : g.shared + " / " + g.sharedMax}</td>
              {view.rules.individual !== null && (
                <td>{g.combined === null ? "—" : g.combined + "%"}</td>
              )}
              <td>
                {g.status} {g.reason}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function TeamDesk({ id }: { id: string }) {
  const [view, set] = useState<TeamDashboard | null>(),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const [reason, note] = useState(""),
    [replay, accept] = useState(false),
    [dirty, edit] = useState(false);
  async function run(action?: object) {
    wait(true);
    fail("");
    try {
      set(await teamDashboard(id, action ? { ...action, reason } : undefined));
      note("");
      edit(false);
      accept(false);
    } catch (e) {
      fail(e instanceof Error ? e.message : "Unable to save this change.");
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    teamDashboard(id)
      .then(set)
      .catch((e: Error) => fail(e.message));
  }, [id]);
  function update(learner: string, change: Partial<TeamMember>) {
    if (!view) return;
    edit(true);
    set({
      ...view,
      members: view.members.map((m) => (m.learner === learner ? { ...m, ...change } : m)),
    });
  }
  const ready = view?.members.every(
    (m) =>
      m.team &&
      m.state !== "In progress" &&
      (m.state === "Submitted" || m.participation !== "present"),
  );
  return (
    <section class="exam-review team-readiness" aria-label="Team readiness">
      <div class="team-line">
        <h2>Team readiness</h2>
        <button
          type="button"
          class="secondary-action"
          disabled={dirty || busy}
          onClick={() => void run()}
        >
          Refresh
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {view === null && <p>No team phase on this exam.</p>}
      {view && (
        <>
          <p>
            {view.members.filter((m) => m.state === "Submitted").length} of {view.members.length}{" "}
            individual submissions · {view.report.teams.filter((g) => g.submitted).length} of{" "}
            {view.report.teams.length} teams submitted
          </p>
          {view.open && (
            <label>
              Reason for changes{" "}
              <input value={reason} maxLength={500} onInput={(e) => note(e.currentTarget.value)} />
            </label>
          )}
          <details open={!view.open}>
            <summary>Roster and participation</summary>
            <div class="team-table">
              <table>
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Individual</th>
                    <th>Team</th>
                    <th>Recorder</th>
                    <th>Participation</th>
                  </tr>
                </thead>
                <tbody>
                  {view.members.map((m) => (
                    <tr key={m.learner}>
                      <th>{m.name}</th>
                      <td>
                        {m.state} {m.adjustments}
                      </td>
                      <td>
                        {view.open ? (
                          m.team
                        ) : (
                          <input
                            size={10}
                            maxLength={60}
                            aria-label={"Team for " + m.name}
                            value={m.team}
                            onInput={(e) => update(m.learner, { team: e.currentTarget.value })}
                          />
                        )}
                      </td>
                      <td>
                        {view.open ? (
                          m.recorder ? (
                            "Recorder"
                          ) : (
                            m.participation === "present" &&
                            !view.report.teams.find((g) => g.team === m.team)?.submitted && (
                              <button
                                type="button"
                                disabled={busy || !reason.trim()}
                                class="secondary-action"
                                onClick={() => void run({ action: "transfer", learner: m.learner })}
                              >
                                Transfer to {m.name}
                              </button>
                            )
                          )
                        ) : (
                          <input
                            type="checkbox"
                            aria-label={"Recorder " + m.name}
                            checked={m.recorder}
                            onChange={(e) =>
                              update(m.learner, { recorder: e.currentTarget.checked })
                            }
                          />
                        )}
                      </td>
                      <td>
                        {view.open ? (
                          <>
                            {m.participation} {m.reason}{" "}
                            {m.participation === "absent" &&
                              ["excused", "makeup"].map((decision) => (
                                <button
                                  type="button"
                                  key={decision}
                                  class="secondary-action"
                                  disabled={busy || !reason.trim()}
                                  onClick={() =>
                                    void run({
                                      action: "eligibility",
                                      learner: m.learner,
                                      decision,
                                    })
                                  }
                                >
                                  {decision}
                                </button>
                              ))}
                          </>
                        ) : (
                          <>
                            <select
                              aria-label={"Participation for " + m.name}
                              value={m.participation}
                              onChange={(e) =>
                                update(m.learner, {
                                  participation: e.currentTarget
                                    .value as TeamMember["participation"],
                                })
                              }
                            >
                              <option value="present">Present</option>
                              <option value="absent">Absent</option>
                              <option value="excused">Excused</option>
                              <option value="makeup">Makeup</option>
                            </select>
                            {m.participation !== "present" && (
                              <input
                                aria-label={"Reason for " + m.name}
                                placeholder="Reason"
                                value={m.reason}
                                onInput={(e) =>
                                  update(m.learner, { reason: e.currentTarget.value })
                                }
                              />
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          {!view.open ? (
            <div class="team-line">
              <button
                type="button"
                class="secondary-action"
                disabled={busy || !dirty}
                onClick={() => void run({ action: "roster", members: view.members })}
              >
                Confirm roster
              </button>
              <button
                type="button"
                class="primary-action"
                disabled={busy || dirty || !ready || !view.report.teams.length}
                onClick={() => void run({ action: "open" })}
              >
                Open discussion
              </button>
            </div>
          ) : (
            <>
              <details>
                <summary>Question performance</summary>
                <div class="team-table">
                  <table>
                    <thead>
                      <tr>
                        <th>Question</th>
                        <th>Individuals correct</th>
                        <th>Teams disagreeing with a member</th>
                        <th>First try correct</th>
                        <th>Solved</th>
                        <th>Students gaining credit after discussion</th>
                      </tr>
                    </thead>
                    <tbody>
                      {view.report.questions.map((q, i) => (
                        <tr key={q.item}>
                          <th>{i + 1}</th>
                          <td>{q.individual}</td>
                          <td>{q.disagreements}</td>
                          <td>{q.first}</td>
                          <td>{q.solved}</td>
                          <td>{q.improved}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
              {view.report.teams.map((g) => (
                <details key={g.team}>
                  <summary>
                    {g.team} · {g.submitted ? g.points + " points" : "In discussion"}
                  </summary>
                  {g.tries.map((t, i) => (
                    <p key={i}>
                      Q{1 + view.report.questions.findIndex((q) => q.item === t.item)} · {t.choice}{" "}
                      · {t.earned} points · {view.members.find((m) => m.learner === t.actor)?.name}{" "}
                      · {new Date(t.at).toLocaleString()}
                    </p>
                  ))}
                </details>
              ))}
              <h3>Grade preview</h3>
              {view.rules.individual !== null && (
                <p>
                  {view.rules.individual}% individual · {100 - view.rules.individual}% team ·
                  Rounded once to two decimal places
                </p>
              )}
              <Grades report={view.report} view={view} />
              {!!view.report.conflicts.length && (
                <label>
                  <input
                    type="checkbox"
                    checked={replay}
                    onChange={(e) => accept(e.currentTarget.checked)}
                  />{" "}
                  Earlier feedback changed retries for {view.report.conflicts.join(", ")}. Accept
                  the recorded tries under the revised key.
                </label>
              )}
              <button
                type="button"
                class="primary-action"
                disabled={
                  busy ||
                  view.report.teams.some((t) => !t.submitted) ||
                  (!!view.report.conflicts.length && (!replay || !reason.trim())) ||
                  (!!view.releases.length && !reason.trim())
                }
                onClick={() => void run({ action: "release", acceptReplay: replay })}
              >
                Release grades
              </button>
              <details>
                <summary>Activity history</summary>
                {view.audit
                  .filter((entry) => entry.kind !== "try")
                  .map((entry, i) => (
                    <p key={i}>
                      {new Date(entry.at).toLocaleString()} · {entry.kind} ·{" "}
                      {view.members.find((m) => m.learner === entry.actor)?.name ?? entry.actor}
                      {entry.reason && " · " + entry.reason}
                    </p>
                  ))}
              </details>
              {view.releases.map((r) => (
                <details key={r.at}>
                  <summary>
                    Released {new Date(r.at).toLocaleString()} · {r.reason}
                  </summary>
                  <Grades report={r.report} view={view} />
                  <button type="button" class="secondary-action" onClick={() => download(r.report)}>
                    Download grades
                  </button>
                </details>
              ))}
            </>
          )}
        </>
      )}
    </section>
  );
}
