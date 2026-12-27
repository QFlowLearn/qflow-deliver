import { Research } from "./Research";
import { useCallback, useEffect, useState } from "preact/hooks";
import {
  annualMethod,
  annualSubject,
  annualTables,
  competencyKey,
  type AnnualCatalog,
  type AnnualFilter,
  type AnnualPeriod,
  type AnnualReview,
  type AnnualPacket,
  type Finding,
  type EvidenceCatalog,
} from "@harbor/attempt-protocol";
import { annualRequest, exportEvidence } from "@/lib/runtime-session";
import { downloadBlobFile } from "@/lib/harbor-runtime/downloads";

const blank: Finding = {
  finding: "",
  owner: "",
  due: "",
  next: "",
  uncertainty: "",
  change: "",
  follows: "",
  outcome: "",
  supersedes: "",
  explanation: "",
};
function initial(program: AnnualCatalog["programs"][number]): AnnualFilter {
  const last = Number(program.courses.at(-1)!.expected.slice(0, 4));
  return {
    program: program.id,
    minimum: 1,
    target: 80,
    scores: "current",
    policy: "latest",
    equivalence: "",
    periods: [last - 1, last].map((year) => ({
      from: year + "-01-01",
      to: year + "-12-31",
      cohort: "",
      exclude: "",
      standard: "",
      threshold: 70,
      skill: "",
      assignments: program.courses
        .filter((c) => c.expected.startsWith(String(year)))
        .map((c) => c.id),
    })),
  };
}

export function AnnualEvidence({ catalog }: { catalog: EvidenceCatalog }) {
  const [research, researchMode] = useState(false);
  const [title, nameQuestion] = useState("");
  const [saved, selectSaved] = useState<string>();
  const [list, setList] = useState<AnnualCatalog>();
  const [filter, setFilter] = useState<AnnualFilter>();
  const [preview, show] = useState<AnnualReview>();
  const [finding, record] = useState<Finding>(blank);
  const [error, fail] = useState("");
  const [message, notify] = useState("");
  const [busy, wait] = useState(false);
  useEffect(() => {
    return void annualRequest<AnnualCatalog>("catalog")
      .then((data) => {
        setList(data);
        if (data.programs.length) setFilter(initial(data.programs[0]));
      })
      .catch((e) => fail(String(e)));
  }, []);
  const run = useCallback(async (fn: () => Promise<void>) => {
    wait(true);
    fail("");
    notify("");
    try {
      await fn();
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }, []);
  const runResearch = useCallback((fn: () => Promise<void>) => void run(fn), [run]);
  if (!list) return <p role="status">{error || "Loading academic periods…"}</p>;
  const program = list.programs.find((p) => p.id === filter?.program);
  const current = list.archive.filter(
    (a) => a.program === program?.id && !list.archive.some((b) => b.supersedes === a.id),
  );
  function change(value: Partial<AnnualFilter>) {
    if (filter) setFilter({ ...filter, ...value });
    show(undefined);
    fail("");
    notify("");
  }
  function period(p: AnnualPeriod, index: number) {
    const courses =
      (p.program ? list!.programs.find((x) => x.id === p.program) : program)?.courses ?? [];
    const skills = new Map(
      catalog.assignments
        .filter((a) => courses.some((c) => c.id === a.id))
        .flatMap((a) => a.competencies)
        .map((c) => [competencyKey(c), c]),
    );
    function update(v: Partial<AnnualPeriod>) {
      const next = { ...p, ...v };
      if (v.from !== undefined || v.to !== undefined)
        next.assignments = courses
          .filter((a) => a.expected >= next.from && a.expected <= next.to)
          .map((a) => a.id);
      change({ periods: filter!.periods.map((other, i) => (i === index ? next : other)) });
    }
    const choices = courses.filter((a) => a.expected >= p.from && a.expected <= p.to);
    const selected = choices.filter((c) => p.assignments.includes(c.id));
    const options = list!.cohorts.map((c) => (
      <option key={c.id} value={c.id}>
        {c.name}
      </option>
    ));
    return (
      <fieldset key={index}>
        <legend>
          {research ? "Period " + (index + 1) : index ? "Current period" : "Prior period"}
        </legend>
        <div class="evidence-fields">
          {research && index > 0 && (
            <label>
              Compare program
              <select
                value={p.program ?? program?.id}
                onChange={(e) =>
                  update({
                    program: e.currentTarget.value,
                    assignments: [],
                    skill: "",
                    cohort: "",
                    exclude: "",
                  })
                }
              >
                {list!.programs.map((x) => (
                  <option value={x.id} key={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {research && index > 1 && (
            <button
              type="button"
              class="secondary-action"
              onClick={() => change({ periods: filter!.periods.filter((_, i) => i !== index) })}
            >
              Remove period
            </button>
          )}
          <label>
            Start
            <input
              type="date"
              required
              value={p.from}
              onChange={(e) => update({ from: e.currentTarget.value })}
            />
          </label>
          <label>
            End
            <input
              type="date"
              required
              value={p.to}
              onChange={(e) => update({ to: e.currentTarget.value })}
            />
          </label>
          <label>
            Eligible cohort
            <select value={p.cohort} onChange={(e) => update({ cohort: e.currentTarget.value })}>
              <option value="">All program members</option>
              {options}
            </select>
          </label>
          <label>
            Exclude cohort
            <select value={p.exclude} onChange={(e) => update({ exclude: e.currentTarget.value })}>
              <option value="">None</option>
              {options}
            </select>
          </label>
          <label>
            Competency and edition
            <select
              required
              value={p.skill}
              onChange={(e) => update({ skill: e.currentTarget.value })}
            >
              <option value="">Choose competency</option>
              {[...skills].map(([key, s]) => (
                <option key={key} value={key}>
                  {[s.label, s.provider, s.id, s.version ?? "Unknown edition", s.uri]
                    .filter(Boolean)
                    .join(" · ")}
                </option>
              ))}
            </select>
          </label>
          <label>
            Approved standard ID
            <input
              required
              maxLength={120}
              value={p.standard}
              onInput={(e) => update({ standard: e.currentTarget.value })}
            />
          </label>
          <label>
            Individual minimum (%)
            <input
              required
              type="number"
              min={1}
              max={100}
              value={p.threshold}
              onInput={(e) => update({ threshold: e.currentTarget.valueAsNumber })}
            />
          </label>
        </div>
        <strong>
          Included assessments ({selected.length} of {choices.length})
        </strong>
        <div class="evidence-choices">
          {choices.map((c) => (
            <label key={c.id}>
              <input
                type="checkbox"
                checked={p.assignments.includes(c.id)}
                onChange={(e) =>
                  update({
                    assignments: e.currentTarget.checked
                      ? [...p.assignments, c.id]
                      : p.assignments.filter((id) => id !== c.id),
                  })
                }
              />
              <span>
                {c.name}
                <small>
                  {c.course} · {c.expected}
                </small>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  function note(field: keyof Finding, label: string, required = true) {
    return (
      <label>
        {label}
        <textarea
          required={required}
          maxLength={500}
          value={finding[field]}
          onInput={(e) => record({ ...finding, [field]: e.currentTarget.value })}
        />
      </label>
    );
  }
  function editor(filter: AnnualFilter) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (research)
            return void run(async () => {
              const result = await annualRequest<{ id: string }>("research-save", {
                filter,
                title,
              });
              selectSaved(result.id);
            });
          return void run(async () =>
            show(await annualRequest<AnnualReview>("preview", { filter })),
          );
        }}
      >
        {research && (
          <label>
            Research question
            <input
              required
              maxLength={120}
              value={title}
              onInput={(e) => nameQuestion(e.currentTarget.value)}
            />
          </label>
        )}
        <div class="evidence-fields">
          <label>
            Program
            <select
              value={filter.program}
              onChange={(e) => {
                change(initial(list!.programs.find((p) => p.id === e.currentTarget.value)!));
                record(blank);
              }}
            >
              {list!.programs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Program target (%)
            <input
              required
              type="number"
              min={1}
              max={100}
              value={filter.target}
              onInput={(e) => change({ target: e.currentTarget.valueAsNumber })}
            />
          </label>
          <label>
            Minimum scored items
            <input
              required
              type="number"
              min={1}
              max={10000}
              value={filter.minimum}
              onInput={(e) => change({ minimum: e.currentTarget.valueAsNumber })}
            />
          </label>
          <label>
            Released scores
            <select
              value={filter.scores}
              onChange={(e) => change({ scores: e.currentTarget.value as AnnualFilter["scores"] })}
            >
              <option value="current">Current revisions</option>
              <option value="original">Before corrections</option>
            </select>
          </label>
          <label>
            Attempts
            <select
              value={filter.policy}
              onChange={(e) => change({ policy: e.currentTarget.value as AnnualFilter["policy"] })}
            >
              <option value="latest">Latest eligible attempt</option>
              <option value="first">First eligible attempt</option>
              {research && <option value="best">Best eligible attempt</option>}
            </select>
          </label>
        </div>
        {filter.periods.map(period)}
        {research && filter.periods.length < 10 && (
          <button
            type="button"
            class="secondary-action"
            onClick={() =>
              change({
                periods: [
                  ...filter.periods,
                  { ...filter.periods.at(-1)!, from: "", to: "", cohort: "", assignments: [] },
                ],
              })
            }
          >
            Add period
          </button>
        )}
        {filter.periods.some((p) => p.skill !== filter.periods[0].skill) && (
          <label>
            Documented equivalence, if approved
            <textarea
              maxLength={500}
              value={filter.equivalence}
              onInput={(e) => change({ equivalence: e.currentTarget.value })}
            />
          </label>
        )}
        <button class="primary-action" type="submit">
          {research ? "Save and preview" : "Preview attainment"}
        </button>
      </form>
    );
  }
  return (
    <fieldset disabled={busy} class="annual-review">
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      <div class="card-actions">
        <button
          class="secondary-action"
          type="button"
          onClick={() => {
            researchMode(!research);
            show(undefined);
            fail("");
            notify("");
            if (research && list.programs.length) setFilter(initial(list.programs[0]));
          }}
        >
          {research ? "Back to annual review" : "Research reports"}
        </button>
      </div>
      {research ? (
        <Research
          key={saved}
          selected={saved}
          run={runResearch}
          copy={(f) => {
            setFilter(f);
            nameQuestion("");
          }}
          editor={!filter || !program ? <p>No program assessments configured.</p> : editor(filter)}
        />
      ) : (
        <>
          <details open={!filter || !!message}>
            <summary>Approved packets ({list.archive.length})</summary>
            {list.archive.map((a) => (
              <article key={a.id}>
                <p>
                  <strong>
                    {a.name} · {a.date.slice(0, 10)}
                  </strong>{" "}
                  · {a.id} {list.archive.some((b) => b.supersedes === a.id) ? " · Superseded" : ""}
                </p>
                <p>
                  {a.change} · {a.finding.owner} · due {a.finding.due} · review {a.next}
                </p>
                <button
                  type="button"
                  class="secondary-action"
                  onClick={() =>
                    void run(async () => downloadBlobFile(await exportEvidence("annual", a.id)))
                  }
                >
                  Download packet
                </button>
                {list.programs.some((p) => p.id === a.program) &&
                  !list.archive.some((b) => b.supersedes === a.id) && (
                    <button
                      class="secondary-action"
                      type="button"
                      onClick={() => {
                        setFilter(a.filter);
                        record({ ...a.finding, supersedes: a.id, explanation: "" });
                        show(undefined);
                        notify("");
                      }}
                    >
                      Prepare correction
                    </button>
                  )}
              </article>
            ))}
          </details>
          {!filter || !program ? (
            <p>No program assessments configured.</p>
          ) : (
            <>
              {editor(filter)}
              {preview && (
                <>
                  <h3>{annualSubject(preview)}</h3>
                  <p role="status">{preview.trend}</p>
                  {annualTables(preview).map((t) => (
                    <div key={t.title} class="evidence-table">
                      <table>
                        <caption>{t.title}</caption>
                        <thead>
                          <tr>
                            {t.headers.map((h) => (
                              <th scope="col" key={h}>
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {t.rows.map(([label, ...cells], i) => (
                            <tr key={i}>
                              <th scope="row">{label}</th>
                              {cells.map((v, j) => (
                                <td key={j}>{v}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
                  <details>
                    <summary>Measure and source revisions</summary>
                    {annualMethod(preview).map((v) => (
                      <p key={v}>{v}</p>
                    ))}
                    <p>{preview.revision}</p>
                  </details>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      return void run(async () => {
                        const packet = await annualRequest<AnnualPacket & { warning: string }>(
                          "approve",
                          { filter, finding, revision: preview.revision },
                        );
                        setList(await annualRequest<AnnualCatalog>("catalog"));
                        show(undefined);
                        record(blank);
                        notify("Approved " + packet.id + " " + packet.warning);
                      });
                    }}
                  >
                    <h3>Committee decision</h3>
                    {finding.supersedes && (
                      <>
                        <p>Supersedes {finding.supersedes}</p>
                        {note("explanation", "Reason for correction")}
                        <button
                          type="button"
                          class="secondary-action"
                          onClick={() => record(blank)}
                        >
                          Cancel correction
                        </button>
                      </>
                    )}
                    {note("finding", "Finding")}
                    {note("change", "Proposed change")}
                    <div class="evidence-fields">
                      <label>
                        Owner
                        <input
                          required
                          maxLength={120}
                          value={finding.owner}
                          onInput={(e) => record({ ...finding, owner: e.currentTarget.value })}
                        />
                      </label>
                      <label>
                        Due date
                        <input
                          required
                          type="date"
                          value={finding.due}
                          onInput={(e) => record({ ...finding, due: e.currentTarget.value })}
                        />
                      </label>
                      <label>
                        Next review period
                        <input
                          required
                          maxLength={120}
                          value={finding.next}
                          onInput={(e) => record({ ...finding, next: e.currentTarget.value })}
                        />
                      </label>
                      <label>
                        Prior action
                        <select
                          value={finding.follows}
                          onChange={(e) =>
                            record({ ...finding, follows: e.currentTarget.value, outcome: "" })
                          }
                        >
                          <option value="">None</option>
                          {current
                            .filter((a) => a.filter.periods[1].to < filter.periods[1].from)
                            .map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.next} · {a.change}
                              </option>
                            ))}
                        </select>
                      </label>
                    </div>
                    {finding.follows && note("outcome", "Follow-up outcome")}
                    {note("uncertainty", "Uncertainty about cause", false)}
                    <button class="primary-action" type="submit">
                      Approve and freeze packet
                    </button>
                  </form>
                </>
              )}
            </>
          )}
        </>
      )}
    </fieldset>
  );
}
