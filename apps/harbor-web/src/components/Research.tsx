import type { ComponentChildren } from "preact";
import { useState, useEffect } from "preact/hooks";
import {
  researchMethods,
  researchRate,
  type AnnualFilter,
  type ResearchQuestion,
  type ResearchReport,
} from "@harbor/attempt-protocol";
import { annualRequest, exportEvidence } from "@/lib/runtime-session";
import { downloadBlobFile } from "@/lib/harbor-runtime/downloads";

type Library = {
  questions: ResearchQuestion[];
  inbox: { title: string; cutoff: string; id: string }[];
  alerts: { at: string; owner: string; status: string }[];
  destinations: { recipient: string; label: string }[];
};
type Run = (fn: () => Promise<void>) => void;
const request = <T,>(action: string, body: Record<string, unknown> = {}) =>
  annualRequest<T>("research-" + action, body);
function Table({
  title,
  headers,
  rows,
}: {
  title: string;
  headers: string[];
  rows: ComponentChildren[][];
}) {
  return (
    <div class="evidence-table" role="region" aria-label={title} tabIndex={0}>
      <table>
        <caption>{title}</caption>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([first, ...cells], i) => (
            <tr key={i}>
              <th scope="row">{first}</th>
              {cells.map((cell, j) => (
                <td key={j}>{cell ?? "—"}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function Results({ data }: { data: ResearchReport }) {
  const { review: r } = data;
  const [search, find] = useState("");
  const items = data.items
    .flat()
    .filter((q) => q.question.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <>
      <p role="status">{r.trend}</p>
      {[...data.changes, ...data.warnings].map((s) => (
        <p key={s}>{s}</p>
      ))}
      <Table
        title="Attainment and coverage"
        headers={["Population", "Eligible / enrolled", "Missing", "Met / eligible", "Rate"]}
        rows={r.years.map((y) => {
          const c = y.rows[0].counts;
          return [
            <>
              {y.rows[0].name}
              <br />
              {y.period}
              <br />
              {y.cohort}
            </>,
            c ? c.sufficient + "/" + c.enrolled : "Suppressed",
            c?.missing,
            c ? c.met + "/" + c.sufficient : null,
            c ? researchRate(c.met, c.sufficient) : null,
          ];
        })}
      />
      {r.years.map((y, i) => (
        <details key={i}>
          <summary>
            {y.rows[0].name} · {y.period} · Evidence
          </summary>
          <p>
            {y.skill.label} · {r.filter.periods[i].standard} · {r.filter.periods[i].threshold}% ·
            Exclude {y.exclude}
          </p>
          <Table
            title="Course and assessment"
            headers={["Name", "Level", "Enrolled", "Assessed", "Eligible", "Met", "Missing"]}
            rows={y.rows
              .slice(1)
              .map((row) => [
                row.name,
                row.level,
                row.counts?.enrolled,
                row.counts?.assessed,
                row.counts?.sufficient,
                row.counts?.met,
                row.counts?.missing,
              ])}
          />
          {y.sources.map((s) => (
            <p key={s.assignment}>
              {s.title} {s.makeup ? "· Makeup" : ""} · {s.mapped} mapped · {s.unmapped} unmapped ·{" "}
              {s.version}
            </p>
          ))}
        </details>
      ))}
      <details>
        <summary>Department activity</summary>
        <Table
          title="Activity by period"
          headers={[
            "Program and period",
            "Exams",
            "Sittings",
            "Students",
            "Submissions",
            "Manually graded",
            "Pending",
            "Mean hours",
            "Excluded",
          ]}
          rows={data.activity.map((a, i) => [
            r.years[i].rows[0].name + " · " + r.years[i].period,
            a?.exams,
            a?.sittings,
            a?.students,
            a?.submissions,
            a?.manual,
            a?.pending,
            a?.hours?.toFixed(2),
            a?.excluded,
          ])}
        />
      </details>
      <details>
        <summary>Question history</summary>
        <label>
          Question identifier
          <input type="search" value={search} onInput={(e) => find(e.currentTarget.value)} />
        </label>
        {!items.length ? (
          <p>No reportable placements.</p>
        ) : (
          <Table
            title="Released responses by placement"
            headers={[
              "Question",
              "Assignment",
              "Version",
              "Placement",
              "Exposure",
              "Scored",
              "Difficulty",
              "Discrimination",
              "Choice counts",
              "Corrections",
              "Limitations",
            ]}
            rows={items.map((q) => [
              q.question,
              q.assignment,
              q.version,
              q.placement,
              q.exposure,
              q.scored,
              q.difficulty?.toFixed(3),
              q.discrimination?.toFixed(3),
              q.distribution?.join(", "),
              q.corrections.join(", ") || null,
              q.reason,
            ])}
          />
        )}
      </details>
      <details>
        <summary>Method and disclosure</summary>
        <p>
          {r.filter.policy} attempt · {r.filter.scores} scores · {r.filter.minimum} mapped items
          minimum · groups of {r.minimum} or more
        </p>
        {researchMethods.map((m) => (
          <p key={m}>{m}</p>
        ))}
      </details>
    </>
  );
}
export function Research({
  editor,
  selected,
  run,
  copy,
}: {
  editor: ComponentChildren;
  selected?: string;
  run: Run;
  copy: (f: AnnualFilter) => void;
}) {
  const [library, set] = useState<Library>(),
    [id, choose] = useState(selected ?? ""),
    [report, show] = useState<ResearchReport>();
  const question = library?.questions.find((q) => q.id === id);
  async function load(next?: string) {
    const data = await request<Library>("list");
    set(data);
    const key = next ?? data.questions[0]?.id ?? "";
    choose(key);
    show(undefined);
    if (key) show(await request<ResearchReport>("preview", { id: key }));
  }
  useEffect(() => {
    run(() => load(selected));
  }, [run, selected]);
  function download(key: string, restricted = false) {
    run(async () =>
      downloadBlobFile(await exportEvidence(restricted ? "identifiers" : "research", key)),
    );
  }
  if (!library) return <p>Loading reports…</p>;
  return (
    <>
      {library.alerts.map((a) => (
        <p role="alert" key={a.owner + a.at}>
          {a.at} · {a.owner} · {a.status}
        </p>
      ))}
      {library.inbox.length > 0 && (
        <details>
          <summary>Report inbox ({library.inbox.length})</summary>
          {library.inbox.map((e) => (
            <button
              type="button"
              class="secondary-action"
              key={e.id}
              onClick={() => download(e.id)}
            >
              {e.title} · {e.cutoff}
            </button>
          ))}
        </details>
      )}
      <label>
        Saved question
        <select
          value={id}
          onChange={(e) => {
            const key = e.currentTarget.value;
            run(() => load(key));
          }}
        >
          <option value="">New question</option>
          {library.questions.map((q) => (
            <option key={q.id} value={q.id}>
              {q.title}
            </option>
          ))}
        </select>
      </label>
      {!question ? (
        editor
      ) : (
        <section class="annual-review" key={id}>
          <div class="card-actions">
            <button type="button" class="secondary-action" onClick={() => run(() => load(id))}>
              Refresh preview
            </button>
            <button
              type="button"
              class="secondary-action"
              onClick={() => {
                copy(question.filter);
                choose("");
              }}
            >
              Edit as new question
            </button>
          </div>
          {report && (
            <>
              <Results data={report} />
              <div class="card-actions">
                <button
                  class="primary-action"
                  type="button"
                  onClick={() =>
                    run(async () => {
                      await request("publish", {
                        id,
                        revision: report.revision,
                        prior: report.prior,
                      });
                      await load(id);
                    })
                  }
                >
                  Publish edition
                </button>
                {question.identifiers && (
                  <button type="button" class="secondary-action" onClick={() => download(id, true)}>
                    Download restricted records
                  </button>
                )}
              </div>
            </>
          )}
          {question.editions.map((e) => (
            <div key={e.id}>
              <button type="button" class="secondary-action" onClick={() => download(e.id)}>
                Download edition · {e.cutoff}
              </button>
            </div>
          ))}
          {question.runs[0] && (
            <p role="status">
              {question.runs[0].at} · {question.runs[0].status}
            </p>
          )}
          <details>
            <summary>Daily delivery · {question.enabled ? "Active" : "Off"}</summary>
            <p>Owner · {question.owner}</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const form = new FormData(e.currentTarget);
                run(async () => {
                  await request("schedule", {
                    id,
                    zone: form.get("zone"),
                    destination: form.get("destination"),
                    hour: Number(form.get("hour")),
                  });
                  await load(id);
                });
              }}
            >
              <div class="evidence-fields">
                <label>
                  Approved inbox
                  <select name="destination" value={question.destination ?? question.owner}>
                    <option value={question.owner}>My report archive</option>
                    {library.destinations
                      .filter((d) => d.recipient !== question.owner)
                      .map((d) => (
                        <option value={d.recipient} key={d.recipient}>
                          {d.label}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Time zone
                  <input
                    required
                    name="zone"
                    value={question.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone}
                  />
                </label>
                <label>
                  Local hour (0–23)
                  <input
                    type="number"
                    name="hour"
                    required
                    min={0}
                    max={23}
                    value={question.hour ?? 9}
                  />
                </label>
              </div>
              <div class="card-actions">
                <button class="secondary-action" type="submit">
                  {question.enabled ? "Update delivery" : "Schedule daily edition"}
                </button>
                {!!question.enabled && (
                  <button
                    type="button"
                    class="secondary-action"
                    onClick={() =>
                      run(async () => {
                        await request("pause", { id });
                        await load(id);
                      })
                    }
                  >
                    Pause delivery
                  </button>
                )}
              </div>
            </form>
            {question.runs.map((r) => (
              <p key={r.at}>
                {r.at} · {r.status}
              </p>
            ))}
          </details>
        </section>
      )}
    </>
  );
}
