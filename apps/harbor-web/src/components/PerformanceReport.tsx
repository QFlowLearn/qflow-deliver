import { useState, useRef } from "preact/hooks";
import {
  reportContent,
  type PerformanceReport,
  type PerformanceWorkspace,
} from "@harbor/attempt-protocol";
import { downloadPerformanceReport, requestPerformanceReport } from "@/lib/runtime-session";
import { downloadBlobFile } from "@/lib/harbor-runtime/downloads";

export function PerformanceReportButton({ assignmentId }: { assignmentId: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<PerformanceWorkspace>();
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const edition = data?.editions.find((e) => e.report.id === selected);
  const report = edition?.report ?? data?.draft;
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (err) {
      dialog.current?.scrollTo(0, 0);
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }
  async function open() {
    dialog.current?.showModal();
    setData(undefined);
    setSelected("");
    await run(async () => {
      const result = await requestPerformanceReport(assignmentId);
      setData(result);
      const current = result.editions[0];
      if (current && !current.superseded) setSelected(current.report.id);
    });
  }
  async function approve() {
    if (!data) return;
    await run(async () => {
      const result = await requestPerformanceReport(assignmentId, {
        summary: data.draft.summary,
        summaries: data.draft.decisions.map((d) => d.summary),
      });
      setData(result);
      setSelected(result.editions[0].report.id);
      dialog.current?.scrollTo(0, 0);
    });
  }
  return (
    <>
      <button class="secondary-action" type="button" onClick={() => void open()}>
        Performance report
      </button>
      <dialog
        ref={dialog}
        class="exam-review performance-dialog"
        aria-label="Assessment performance report"
      >
        <header>
          <h2>Performance report</h2>
          <button type="button" class="secondary-action" onClick={() => dialog.current?.close()}>
            Close report
          </button>
        </header>
        {error && <p role="alert">{error}</p>}
        {busy && <p role="status">Preparing report…</p>}
        {data && report && (
          <>
            <div class="report-tools">
              <label>
                Edition
                <select
                  value={selected}
                  disabled={busy}
                  onChange={(e) => {
                    setSelected(e.currentTarget.value);
                    setError("");
                  }}
                >
                  <option value="">Draft {data.draft.edition}</option>
                  {data.editions.map((e) => (
                    <option key={e.report.id} value={e.report.id}>
                      Edition {e.report.edition} · {e.superseded ? "Superseded" : "Approved"}
                    </option>
                  ))}
                </select>
              </label>
              {edition && (
                <button
                  type="button"
                  class="primary-action"
                  disabled={busy}
                  onClick={() =>
                    void run(async () =>
                      downloadBlobFile({
                        filename: report.id + ".pdf",
                        blob: await downloadPerformanceReport(assignmentId, report.id),
                      }),
                    )
                  }
                >
                  Download PDF
                </button>
              )}
            </div>
            {!edition && (
              <>
                {!report.reviewedAt && (
                  <p role="alert">
                    Finish the exam review before approval.{" "}
                    {report.decisions.filter((d) => d.unresolved).length} decisions pending.
                  </p>
                )}
                <details class="report-editor" open={report.decisions.length <= 3}>
                  <summary>Text for distribution</summary>
                  <p>Leave out names, questions, answers and private notes.</p>
                  <label>
                    Faculty summary
                    <textarea
                      maxLength={800}
                      value={report.summary}
                      onInput={(e) =>
                        setData({ ...data, draft: { ...report, summary: e.currentTarget.value } })
                      }
                    />
                  </label>
                  {report.decisions.map((d, i) => (
                    <label key={d.number}>
                      Item {d.number} rationale{" "}
                      <small>
                        {d.scoring} {d.followUp}
                      </small>
                      <textarea
                        maxLength={600}
                        value={d.summary}
                        onInput={(e) =>
                          setData({
                            ...data,
                            draft: {
                              ...report,
                              decisions: report.decisions.map((row, j) =>
                                i === j ? { ...row, summary: e.currentTarget.value } : row,
                              ),
                            },
                          })
                        }
                      />
                    </label>
                  ))}
                </details>
              </>
            )}
            <ReportProof report={report} />
            {!edition && (
              <div class="report-tools">
                <button
                  type="button"
                  class="primary-action"
                  disabled={busy || !report.reviewedAt || !report.submissions}
                  onClick={() => void approve()}
                >
                  Approve and save edition
                </button>
              </div>
            )}
          </>
        )}
      </dialog>
    </>
  );
}

function ReportProof({ report: r }: { report: PerformanceReport }) {
  const c = reportContent(r);
  return (
    <article class="report-proof" lang="en-US">
      <header>
        {c.label} · {c.edition}
      </header>
      <h2>{r.title}</h2>
      <dl>
        {c.metrics.map(([key, value]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <strong>{c.impact}</strong>
      {c.warning && (
        <p>
          <strong>{c.warning}</strong>
        </p>
      )}
      {r.summary && <p>{r.summary}</p>}
      <p>{c.scope}</p>
      {r.decisions.length ? (
        [c.decisions, c.statistics].map((section) => (
          <section key={section.title}>
            <h3>{section.title}</h3>
            <table>
              <thead>
                <tr>
                  {section.headers.map((h) => (
                    <th scope="col" key={h}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {section.rows.map((row) => (
                  <tr key={row[0]}>
                    {row.map((value, i) => (
                      <td key={i}>{value}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))
      ) : (
        <p>No items required a faculty decision.</p>
      )}
      <h3>Method and scope</h3>
      {c.notes.map((n) => (
        <p key={n}>{n}</p>
      ))}
      <footer>
        <strong>{c.approval}</strong>
        <p>{c.version}</p>
        {r.distribution}
      </footer>
    </article>
  );
}
