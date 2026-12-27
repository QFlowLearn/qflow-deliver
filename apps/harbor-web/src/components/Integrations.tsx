import { useEffect, useRef, useState } from "preact/hooks";
import type {
  CampusOverview,
  CampusReview,
  CampusGrade,
  InstitutionWorkspace,
} from "@harbor/attempt-protocol";
import { integrationRequest as request } from "@/lib/runtime-session";
import { downloadBlobFile } from "@/lib/harbor-runtime/downloads";
import { GradeRegister } from "./GradeRegister";
type Input = Record<string, unknown>;
function date(at?: string | null) {
  return at ? new Date(at).toLocaleString() : "Not verified";
}
export function Integrations({ data }: { data: InstitutionWorkspace }) {
  const [overview, set] = useState<CampusOverview>();
  const [exam, select] = useState("");
  const [grades, list] = useState<CampusGrade[]>([]);
  const [error, fail] = useState(""),
    [message, say] = useState("");
  const [clock, setClock] = useState(0);
  const [busy, wait] = useState(false);
  const [preview, show] = useState<{ input: Input; review: CampusReview }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const connection = overview?.connections.find((c) => c.exam === exam);
  const publication = overview?.publications.find((p) => p.exam === exam);
  const launches = overview?.launches.filter((l) => l.kind !== "Student") ?? [];
  const [source, pick] = useState("");
  const observed = launches.find(
    (l) => JSON.stringify([l.registration, l.context, l.subject]) === source,
  );
  function run(action: () => Promise<void>) {
    execute(action).catch(() => fail("Connection unavailable."));
  }
  async function execute(action: () => Promise<void>) {
    wait(true);
    fail("");
    say("");
    show(undefined);
    try {
      await action();
    } catch (e) {
      fail(e instanceof Error ? e.message : "Connection unavailable.");
    } finally {
      wait(false);
    }
  }
  async function refresh(id: string) {
    const o = await request<CampusOverview>({ operation: "overview" });
    setClock(Date.now());
    set(o);
    const selected = id || o.connections[0]?.exam || "";
    select(selected);
    list([]);
    if (o.connections.some((c) => c.exam === selected))
      list(await request<CampusGrade[]>({ operation: "grades", exam: selected }));
  }
  useEffect(() => {
    run(() => refresh(""));
  }, []);
  useEffect(() => {
    if (preview || error) heading.current?.focus();
  }, [preview, error]);
  function review(input: Input) {
    run(async () => {
      const payload = { ...input, exam };
      show({ input: payload, review: await request<CampusReview>(payload) });
    });
  }
  const canSync = !!connection && !connection.revoked && Date.parse(connection.expires) > clock;
  const rosterAvailable =
    canSync &&
    launches.some(
      (l) =>
        l.registration === connection.registration &&
        l.context === connection.context &&
        l.subject === connection.subject &&
        l.roster,
    );
  const ack = overview?.verified.find((v) => v.exam === exam)?.at;
  const status = [
    [
      "Teaching access",
      connection?.revoked
        ? "Revoked"
        : connection && Date.parse(connection.expires) <= clock
          ? "Expired"
          : date(connection?.verified),
    ],
    [
      "Course link",
      connection?.placement ? date(connection.placement) : "Select and open the exam in the course",
    ],
    ["Instructor launch", date(connection?.instructor_at)],
    ["Student launch", date(connection?.student)],
    [
      "Enrollment",
      !canSync
        ? "Renew teaching access"
        : rosterAvailable
          ? date(connection?.synced)
          : "Grant roster access and reopen the course",
    ],
    ["Grade return", date(ack)],
  ];
  if (!overview) return <p role={error ? "alert" : "status"}>{error || "Loading connections…"}</p>;
  return (
    <>
      <section class="campus-preview">
        <div class="campus-title">
          <h2>Integrations</h2>
          <button
            type="button"
            class="secondary-action"
            disabled={busy}
            onClick={() => run(() => refresh(exam))}
          >
            Refresh
          </button>
        </div>
        {overview.platforms.length === 0 ? (
          <p>
            Register your learning platform in <a href="/lms">LMS settings</a>.
          </p>
        ) : (
          overview.platforms.map((p) => (
            <div key={p.id} class="campus-title">
              <strong>{p.issuer}</strong>
              <span>Deployment {p.deployment}</span>
            </div>
          ))
        )}
        {overview.sources.map((s) => (
          <p key={s.name}>
            {s.name} · {s.status} · {date(s.updated)}
          </p>
        ))}
        <label class="field">
          Assessment
          <select
            disabled={busy}
            value={exam}
            onChange={(e) => {
              const id = e.currentTarget.value;
              pick("");
              select(id);
              list([]);
              run(() => refresh(id));
            }}
          >
            <option value="">Select assessment</option>
            {data.exams.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </label>
      </section>
      <div ref={heading} tabIndex={-1}>
        {error && <p role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
        {preview && (
          <section class="campus-preview">
            <h2>Review changes</h2>
            {preview.review.issues?.map((i) => (
              <p role="alert" key={i}>
                {i}
              </p>
            ))}
            {preview.review.subjects && (
              <Matches people={data.people} review={review} subjects={preview.review.subjects} />
            )}
            <div class="campus-checks">
              {preview.review.changes.map((s, i) => (
                <p key={i}>{s}</p>
              ))}
            </div>
            <div class="card-actions">
              <button type="button" class="secondary-action" onClick={() => show(undefined)}>
                Back
              </button>
              {preview.review.token && (
                <button
                  type="button"
                  class="primary-action"
                  disabled={busy || !!preview.review.issues.length}
                  onClick={() =>
                    run(async () => {
                      await request({ ...preview.input, token: preview.review.token });
                      await refresh(exam);
                      say(
                        preview.input.operation === "send"
                          ? "Grade return finished. Review the updated statuses."
                          : "Saved.",
                      );
                    })
                  }
                >
                  Apply changes
                </button>
              )}
            </div>
          </section>
        )}
      </div>
      {exam && (
        <fieldset
          class="connection-stack"
          disabled={busy || !!preview}
          key={exam + connection?.verified}
        >
          {connection && (
            <div class="campus-preview">
              <h2>{connection.title}</h2>
              <p>
                Course {connection.context} · {connection.maximum} points
              </p>
              <p>
                Owner ·{" "}
                {data.people.find((p) => p.id === connection.owner)?.name ?? connection.owner}
              </p>
              <div class="campus-fields">
                {status.map(([label, value]) => (
                  <div key={label}>
                    <strong>{label}</strong>
                    <p>{value}</p>
                  </div>
                ))}
              </div>
              <details>
                <summary>Course settings</summary>
                <p>Teaching access ends {date(connection.expires)}</p>
                <p>People and enrollment · Course roster</p>
                <p>
                  Staff access · Institution grants
                  {connection.receipt ? " and Author membership" : ""}
                </p>
                <p>Accommodations · Deliver learner overrides</p>
              </details>
              {connection.receipt && (
                <details>
                  <summary>Author publication</summary>
                  <p>Workspace {connection.workspace}</p>
                  <p>Member {connection.member}</p>
                  <p>Edition {connection.version}</p>
                  <p>Receipt {connection.receipt}</p>
                </details>
              )}
              <div class="card-actions">
                <button
                  type="button"
                  class="primary-action"
                  disabled={!rosterAvailable}
                  onClick={() => review({ operation: "roster" })}
                >
                  Preview enrollment
                </button>
                <button
                  type="button"
                  class="secondary-action"
                  disabled={!rosterAvailable}
                  onClick={() => review({ operation: "verify" })}
                >
                  Verify access and roster
                </button>
                <button
                  type="button"
                  class="secondary-action"
                  onClick={() =>
                    downloadBlobFile({
                      filename: "integration-status.json",
                      blob: new Blob(
                        [
                          JSON.stringify(
                            {
                              checks: status,
                              counts: grades.reduce<Record<string, number>>(
                                (acc, g) => ({ ...acc, [g.stage]: (acc[g.stage] ?? 0) + 1 }),
                                {},
                              ),
                            },
                            null,
                            2,
                          ),
                        ],
                        { type: "application/json" },
                      ),
                    })
                  }
                >
                  Download diagnostics
                </button>
              </div>
              {rosterAvailable && (
                <details>
                  <summary>Match a campus identity</summary>
                  <Matches people={data.people} review={review} />
                </details>
              )}
            </div>
          )}
          <details open={!connection}>
            <summary>{connection ? "Manage teaching access" : "Connect course"}</summary>
            {!launches.length ? (
              <p>Open QFlow from the course as an instructor first.</p>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!observed) return;
                  const fields = Object.fromEntries(new FormData(e.currentTarget));
                  review({
                    operation: "connect",
                    registration: observed.registration,
                    context: observed.context,
                    subject: observed.subject,
                    ...fields,
                    expires: new Date(
                      typeof fields.expires === "string" ? fields.expires : "",
                    ).toISOString(),
                  });
                }}
              >
                <fieldset>
                  <label class="field">
                    Instructor and course
                    <select required value={source} onChange={(e) => pick(e.currentTarget.value)}>
                      <option value="">Select a verified launch</option>
                      {launches
                        .filter(
                          (l, i) =>
                            launches.findIndex(
                              (a) =>
                                a.registration === l.registration &&
                                a.context === l.context &&
                                a.subject === l.subject,
                            ) === i,
                        )
                        .map((l) => (
                          <option
                            key={l.registration + l.context + l.subject}
                            value={JSON.stringify([l.registration, l.context, l.subject])}
                          >
                            {l.name} · {l.context} · {l.subject}
                          </option>
                        ))}
                    </select>
                  </label>
                  <div class="campus-fields">
                    {publication && (
                      <label class="field">
                        Author member ID
                        <input name="member" required defaultValue={connection?.member ?? ""} />
                      </label>
                    )}
                    <label class="field">
                      Teaching access ends
                      <input type="datetime-local" name="expires" required />
                    </label>
                    <label class="field">
                      Grade maximum
                      <input
                        readOnly={!!connection}
                        type="number"
                        step="any"
                        min=".01"
                        required
                        name="maximum"
                        defaultValue={connection?.maximum}
                      />
                    </label>
                  </div>
                  <div class="card-actions">
                    <button type="submit" class="primary-action">
                      Preview access
                    </button>
                    {connection && !connection.revoked && (
                      <button
                        class="secondary-action"
                        type="button"
                        onClick={() => review({ operation: "revoke" })}
                      >
                        End teaching access
                      </button>
                    )}
                  </div>
                </fieldset>
              </form>
            )}
          </details>
          {connection && (
            <>
              <GradeRegister key={clock} rows={grades} review={review} />
              <details>
                <summary>Term rollover</summary>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    review({
                      operation: "rollover",
                      next: new FormData(e.currentTarget).get("next"),
                    });
                  }}
                >
                  <fieldset>
                    <label class="field">
                      Next course identifier
                      <input name="next" required />
                    </label>
                    <button type="submit" class="secondary-action">
                      Preview next term
                    </button>
                  </fieldset>
                </form>
              </details>
              <details>
                <summary>Activity</summary>
                {overview.history
                  .filter((h) => h.exam === exam)
                  .map((h) => (
                    <p key={h.at}>
                      {date(h.at)} · {h.summary} · {h.actor}
                    </p>
                  ))}
              </details>
            </>
          )}
        </fieldset>
      )}
    </>
  );
}

function Matches({
  people,
  review,
  subjects,
}: {
  people: InstitutionWorkspace["people"];
  review: (input: Input) => void;
  subjects?: { name: string; subject: string }[];
}) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const matches = Object.fromEntries(
          (subjects ?? [{ subject: data.get("subject") }]).map((p, i) => [
            p.subject,
            data.get("person-" + i),
          ]),
        );
        review({ operation: "roster", links: matches });
      }}
    >
      <fieldset>
        {!subjects && (
          <label class="field">
            Platform subject
            <input name="subject" required />
          </label>
        )}
        {(subjects ?? [{ subject: "", name: "Existing person" }]).map((s, i) => (
          <label class="field" key={s.subject}>
            {s.name} {s.subject}
            <select name={"person-" + i} required>
              <option value="">Select person</option>
              {subjects && <option value="distinct">Keep separate</option>}
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.id}
                </option>
              ))}
            </select>
          </label>
        ))}
        <button type="submit" class="secondary-action">
          Preview enrollment
        </button>
      </fieldset>
    </form>
  );
}
