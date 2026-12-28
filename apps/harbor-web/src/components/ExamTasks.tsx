import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { ReviewWorkspace } from "./ExamReview";
import { ReportWorkspace } from "./PerformanceReport";
import { TeamDesk } from "./TeamDesk";
import { teamDashboard } from "@/lib/runtime-session";
import { FollowUp } from "./FollowUp";

const tasks = {
  "#exam-overview": "Overview",
  "#exam-review": "Review exam",
  "#exam-teams": "Teams",
  "#exam-follow-up": "Follow-up",
  "#exam-report": "Performance report",
};
const current = () => (Object.hasOwn(tasks, location.hash) ? location.hash : "#exam-overview");

export function ExamTasks({
  id,
  allowed,
  children,
}: {
  id: string;
  allowed: boolean | undefined;
  children: ComponentChildren;
}) {
  const [teams, setTeams] = useState(false);
  useLayoutEffect(() => {
    if (allowed && id)
      void teamDashboard(id)
        .then((v) => setTeams(!!v))
        .catch(() => setTeams(false));
  }, [allowed, id]);
  const [task, setTask] = useState(current);
  const [filters, setFilters] = useState({ reason: "", state: "", selected: "" });
  const nav = useRef<HTMLElement>(null);
  // The parent keys this workspace by assignment. Keep a correction preview
  // mounted while its own successful save refreshes the capabilities.
  const [opened, setOpened] = useState(allowed === true);
  useLayoutEffect(() => {
    if (allowed !== undefined) setOpened(allowed);
  }, [allowed]);
  const active = (allowed ?? opened) && id ? task : "#exam-overview";
  useLayoutEffect(() => {
    const changed = () => {
      setTask(current());
      nav.current?.querySelector<HTMLAnchorElement>('a[href="' + current() + '"]')?.focus();
    };
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  return (
    <>
      {(allowed ?? opened) && id && (
        <nav class="exam-tasks" ref={nav} aria-label="Exam results">
          {Object.entries(tasks)
            .filter(([hash]) => hash !== "#exam-teams" || teams)
            .map(([hash, label]) => (
              <a key={hash} href={hash} aria-current={active === hash ? "page" : undefined}>
                {label}
              </a>
            ))}
        </nav>
      )}
      <div class="analytics-overview" hidden={active !== "#exam-overview"}>
        {children}
      </div>
      {active === "#exam-review" && (
        <section class="exam-review" aria-label="Exam review">
          <h1>Exam review</h1>
          <ReviewWorkspace
            assignmentId={id}
            filters={filters}
            updateFilters={(patch) => setFilters((old) => ({ ...old, ...patch }))}
          />
        </section>
      )}
      {active === "#exam-report" && <ReportWorkspace assignmentId={id} />}
      {active === "#exam-teams" && <TeamDesk id={id} />}
      {active === "#exam-follow-up" && <FollowUp assignmentId={id} />}
    </>
  );
}
