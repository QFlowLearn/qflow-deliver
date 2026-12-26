import { useCallback, useState, useEffect, useRef } from "preact/hooks";
import {
  reportContent,
  type PerformanceReport,
  type PerformanceWorkspace,
} from "@harbor/attempt-protocol";
import { downloadPerformanceReport, requestPerformanceReport } from "@/lib/runtime-session";
import { downloadBlobFile } from "@/lib/harbor-runtime/downloads";

export function ReportWorkspace({ assignmentId }: { assignmentId: string }) {
  const panel = useRef<HTMLElement>(null);
  const [data, setData] = useState<PerformanceWorkspace>();
  const [reason, setReason] = useState("");
  const [release, setRelease] = useState(false);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const edition = data?.editions.find((e) => e.report.id === selected);
  const report = edition?.report ?? data?.draft;
  const run = useCallback(async (task: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (err) {
      panel.current?.scrollIntoView({ block: "nearest" });
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }, []);
  const open = useCallback(async () => {
    setData(undefined);
    setReason("");
    setRelease(false);
    setSelected("");
    await run(async () => {
      const result = await requestPerformanceReport(assignmentId);
      setData(result);
      const current = result.editions[0];
      if (current && !current.superseded) setSelected(current.report.id);
    });
  }, [assignmentId, run]);
  async function approve() {
    if (!data) return;
    await run(async () => {
      const result = await requestPerformanceReport(assignmentId, {
        release,
        summary: data.draft.summary,
        summaries: data.draft.decisions.map((d) => d.summary),
      });
      setData(result);
      setRelease(false);
      setSelected(result.editions[0].report.id);
      panel.current?.scrollIntoView({ block: "nearest" });
    });
  }
  useEffect(() => {
    void open().catch((e) => setError(String(e)));
  }, [open]);
  return (
    <section
      ref={panel}
      class="exam-review performance-dialog"
      aria-label="Assessment performance report"
    >
      <h1>Performance report</h1>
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
                class="secondary-action"
                disabled={busy}
                onClick={() =>
                  void run(async () =>
                    downloadBlobFile({
                      filename: report.id + ".html",
                      blob: await downloadPerformanceReport(assignmentId, report.id, "html"),
                    }),
                  )
                }
              >
                Download HTML
              </button>
            )}
            {edition && report.pdfLimitation && <p role="status">{report.pdfLimitation}</p>}
            {edition && !report.pdfLimitation && (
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
          {data.policyHistory?.map((h) => (
            <details key={h.edition}>
              <summary>Standard approved {h.approved_at}</summary>
              {h.actor} · {h.edition} · {h.reason}
            </details>
          ))}
          {data.amendment && (
            <details>
              <summary>Review new Author standard</summary>
              <p>
                {data.amendment.from} → {data.amendment.to} · {data.draft.title} · All{" "}
                {data.amendment.attempts} completed attempts and future submissions for this
                assignment.
              </p>
              <p>{data.amendment.impact}</p>
              <label>
                Reason for amendment
                <textarea value={reason} onInput={(e) => setReason(e.currentTarget.value)} />
              </label>
              <button
                type="button"
                disabled={busy || !reason.trim()}
                onClick={() =>
                  void run(async () => {
                    if (!data.amendment) return;
                    const { previous, edition, impact } = data.amendment;
                    setData(
                      await requestPerformanceReport(assignmentId, {
                        action: "amend",
                        previous,
                        edition,
                        impact,
                        reason,
                      }),
                    );
                    setReason("");
                    setSelected("");
                    setRelease(false);
                  })
                }
              >
                Approve amendment and withhold new decisions
              </button>
            </details>
          )}
          {!edition && (
            <>
              {!report.reviewedAt && (
                <p role="alert">
                  Finish the exam review before approval.{" "}
                  {report.decisions.filter((d) => d.unresolved).length} decisions pending.
                </p>
              )}
              {report.passing && (
                <label>
                  <input
                    type="checkbox"
                    checked={release}
                    onChange={(e) => setRelease(e.currentTarget.checked)}
                  />{" "}
                  Release decisions to these learners on approval
                </label>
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
    </section>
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
      {r.released && <p>Decisions released with this edition.</p>}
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
                    {row.map((value, i) =>
                      i === 0 ? (
                        <th key={i} scope="row">
                          {value}
                        </th>
                      ) : (
                        <td key={i}>{value}</td>
                      ),
                    )}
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
