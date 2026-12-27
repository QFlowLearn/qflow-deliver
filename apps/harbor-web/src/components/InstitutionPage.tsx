import { ExamDay } from "./ExamDay";
import { Integrations } from "./Integrations";
import { Accessibility } from "./Accessibility";
import { useEffect, useRef, useState } from "preact/hooks";
import type {
  EvidenceCatalog,
  InstitutionWorkspace,
  InstitutionPreview,
  TimingPreview,
} from "@harbor/attempt-protocol";
import {
  institutionAccess,
  institutionCatalog,
  institutionAction,
  annualSources,
} from "@/lib/runtime-session";
import { downloadBlobFile } from "@/lib/harbor-runtime/downloads";
import { Accreditation } from "./Accreditation";
import { AnnualEvidence } from "./AnnualEvidence";
import { InstitutionForms, Timing } from "./InstitutionForms";
import "./institution.css";

function exceptions(preview: InstitutionPreview) {
  const lines = [
    "Issue",
    ...[...preview.errors, ...preview.warnings].map(
      (v) => '"' + (/^[=+@\s-]/.test(v) ? "'" : "") + v.replaceAll('"', '""') + '"',
    ),
  ];
  downloadBlobFile({
    filename: "institution-exceptions.csv",
    blob: new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8" }),
  });
}
function command(form: HTMLFormElement) {
  const input = new FormData(form);
  const result: Record<string, unknown> = Object.fromEntries(input);
  for (const key of ["cohorts", "sections", "units", "people"]) result[key] = input.getAll(key);
  if (typeof result.expires === "string" && result.expires)
    result.expires = new Date(result.expires).toISOString();
  return result;
}
export function InstitutionPage() {
  const [data, set] = useState<InstitutionWorkspace>();
  const [day, coordinate] = useState(false);
  const [register, enable] = useState(false);
  const [annual, setAnnual] = useState<EvidenceCatalog>();
  const [page, select] = useState("Structure");
  const [notice, tell] = useState("");
  const [error, fail] = useState("");
  const [busy, wait] = useState(true);
  const [review, show] = useState<{
    input: Record<string, unknown>;
    preview: InstitutionPreview;
  }>();
  const [timing, display] = useState<TimingPreview>();
  const [revision, reset] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  async function run(work: () => Promise<void>) {
    wait(true);
    fail("");
    tell("");
    try {
      await work();
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    void run(async () => {
      const access = await institutionAccess();
      enable(access.accreditation);
      coordinate(access.coordinate);
      if (!access.coordinate && !access.manage && !access.annual && !access.accreditation)
        throw Error("You need institution or annual review access.");
      if (access.coordinate && (location.search.includes("examDay=") || !access.manage))
        select("Exam day");
      if (access.manage) {
        const workspace = await institutionCatalog();
        set(workspace);
        if (!workspace.admin) select(access.coordinate ? "Exam day" : "Enrollment");
      } else if (!access.coordinate) select(access.annual ? "Annual review" : "Accreditation");
      if (access.annual) setAnnual(await annualSources());
    }).catch((e) => fail(String(e)));
  }, []);
  useEffect(() => {
    if (review || timing) heading.current?.focus();
  }, [review, timing]);
  function clear() {
    show(undefined);
    display(undefined);
    fail("");
    tell("");
  }
  const tabs = [
    ...(day ? ["Exam day"] : []),
    ...(data
      ? data.admin
        ? [
            "Structure",
            "Enrollment",
            "Access",
            "Policies",
            "Integrations",
            "Rollover",
            "Activity",
            "Accessibility",
          ]
        : ["Enrollment", "Access", "Activity"]
      : []),
    ...(annual ? ["Annual review"] : []),
    ...(register ? ["Accreditation"] : []),
  ];
  return (
    <section class="campus">
      <h1>Institution</h1>
      <nav aria-label="Institution" class="exam-tasks">
        {tabs.map((tab) => (
          <button
            type="button"
            key={tab}
            disabled={busy}
            aria-current={page === tab ? "page" : undefined}
            onClick={() => {
              clear();
              if (tab !== "Exam day" && location.search.includes("examDay="))
                history.replaceState(null, "", location.pathname);
              select(tab);
            }}
          >
            {tab}
          </button>
        ))}
      </nav>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {busy && <p role="status">Loading…</p>}
      {page === "Exam day" && day ? (
        <ExamDay />
      ) : page === "Integrations" && data?.admin ? (
        <Integrations data={data} />
      ) : page === "Accessibility" && data?.admin ? (
        <Accessibility />
      ) : page === "Accreditation" && register ? (
        <Accreditation />
      ) : page === "Annual review" && annual ? (
        <AnnualEvidence catalog={annual} />
      ) : (
        data && (
          <>
            <form
              hidden={!!review}
              key={page + revision}
              onInput={clear}
              onSubmit={(event) => {
                event.preventDefault();
                const input = command(event.currentTarget);
                void run(async () => {
                  if (input.operation === "timing")
                    display(await institutionAction<TimingPreview>(input));
                  else show({ input, preview: await institutionAction<InstitutionPreview>(input) });
                }).catch((e) => fail(String(e)));
              }}
            >
              <fieldset disabled={busy}>
                <InstitutionForms clear={clear} page={page} data={data} button={previewButton} />
              </fieldset>
            </form>
            {timing && (
              <section>
                <h2 tabIndex={-1} ref={heading}>
                  {timing.exam}
                </h2>
                <Timing timing={timing} />
              </section>
            )}
            {review && (
              <section class="campus-preview">
                <h2 tabIndex={-1} ref={heading}>
                  Review changes
                </h2>
                <strong>{review.preview.summary}</strong>
                {review.preview.errors.length > 0 && (
                  <div role="alert">
                    <h3>Resolve before applying</h3>
                    {review.preview.errors.map((x, n) => (
                      <p key={n}>{x}</p>
                    ))}
                  </div>
                )}
                {review.preview.warnings.length > 0 && (
                  <details open>
                    <summary>Check these effects ({review.preview.warnings.length})</summary>
                    {review.preview.warnings.map((x, n) => (
                      <p key={n}>{x}</p>
                    ))}
                  </details>
                )}
                {review.preview.changes.length > 0 && (
                  <details open>
                    <summary>Changes ({review.preview.changes.length})</summary>
                    {review.preview.changes.map((x, n) => (
                      <p key={n}>{x}</p>
                    ))}
                  </details>
                )}
                <div class="card-actions">
                  <button
                    type="button"
                    class="secondary-action"
                    disabled={busy}
                    onClick={() => {
                      clear();
                      requestAnimationFrame(() => previewButton.current?.focus());
                    }}
                  >
                    Back to edit
                  </button>
                  {!!(review.preview.errors.length + review.preview.warnings.length) && (
                    <button
                      type="button"
                      class="secondary-action"
                      onClick={() => exceptions(review.preview)}
                    >
                      Download exceptions
                    </button>
                  )}
                  <button
                    type="button"
                    class="primary-action"
                    disabled={busy || !!review.preview.errors.length}
                    onClick={() =>
                      void run(async () => {
                        set(
                          await institutionAction<InstitutionWorkspace>(
                            review.input,
                            review.preview.token,
                          ),
                        );
                        show(undefined);
                        reset((n) => n + 1);
                        tell("Saved · " + review.preview.summary);
                      }).catch((e) => fail(String(e)))
                    }
                  >
                    Apply changes
                  </button>
                </div>
              </section>
            )}
          </>
        )
      )}
    </section>
  );
}
