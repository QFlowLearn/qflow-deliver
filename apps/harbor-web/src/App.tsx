import { InstitutionPage } from "@/components/InstitutionPage";
import { SupportDesk } from "./components/SupportDesk";
import { deskRequest, institutionAccess } from "@/lib/runtime-session";
import { useRef, useState } from "preact/hooks";
import { reportUiError } from "@/lib/ui-errors";
import { examHref, examPages } from "@/lib/exam-navigation";
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  useSetup,
  watch,
} from "@/lib/preact-reactivity";

import HarborDetailsPage from "@/components/HarborDetailsPage";
import StudentResults from "@/components/session/StudentResults";
import HarborHistoryPage from "@/components/HarborHistoryPage";
import HarborHomePage from "@/components/HarborHomePage";
import HarborInstructorAnalyticsPage from "@/components/HarborInstructorAnalyticsPage";
import HarborInstructorAssessmentsPage from "@/components/HarborInstructorAssessmentsPage";
import HarborInstructorLmsPage from "@/components/HarborInstructorLmsPage";
import HarborManualScoringPage from "@/components/HarborManualScoringPage";
import HarborInstructorRosterPage from "@/components/HarborInstructorRosterPage";
import HarborLaunchPage from "@/components/HarborLaunchPage";
import HarborPasswordAuthPage from "@/components/HarborPasswordAuthPage";
import HarborResultsOpsPage from "@/components/HarborResultsOpsPage";
import HarborSessionPage from "@/components/HarborSessionPage";
import { provideHarborRuntime } from "@/lib/harbor-runtime";

export type HarborPage =
  | "home"
  | "assessments"
  | "analytics"
  | "roster"
  | "support"
  | "institution"
  | "manual-scoring"
  | "lms"
  | "results-ops"
  | "launch"
  | "session"
  | "history"
  | "login"
  | "forgot-password"
  | "reset-password"
  | "details";

type NavItem = {
  id: HarborPage;
  label: string;
};

const PATH_BY_PAGE: Record<HarborPage, string> = {
  home: "/",
  assessments: "/assessments",
  analytics: "/analytics",
  roster: "/roster",
  support: "/support",
  institution: "/institution",
  "manual-scoring": "/manual-scoring",
  lms: "/lms",
  "results-ops": "/results-ops",
  launch: "/launch",
  session: "/session",
  history: "/history",
  login: "/login",
  "forgot-password": "/forgot-password",
  "reset-password": "/reset-password",
  details: "/details",
};

function createNavItem(id: HarborPage, label: string): NavItem {
  return { id, label };
}

function readPageFromLocation(): HarborPage {
  switch (window.location.pathname) {
    case "/assessments":
    case "/assignments":
      return "assessments";
    case "/analytics":
      return "analytics";
    case "/roster":
      return "roster";
    case "/support":
      return "support";
    case "/institution":
      return "institution";
    case "/manual-scoring":
      return "manual-scoring";
    case "/lms":
      return "lms";
    case "/results-ops":
      return "results-ops";
    case "/launch":
      // A published-version management link opens the instructor workspace.
      if (
        new URL(window.location.href).searchParams.has("assessmentVersionId") &&
        !new URL(window.location.href).searchParams.has("mode")
      )
        return "assessments";
      return "launch";
    case "/session":
      return "session";
    case "/history":
      return "history";
    case "/login":
      return "login";
    case "/forgot-password":
      return "forgot-password";
    case "/reset-password":
      return "reset-password";
    case "/details":
      return "details";
    default:
      return "home";
  }
}

function buildPageHref(page: HarborPage): string {
  return examHref(window.location.href, PATH_BY_PAGE[page]);
}

export default function App() {
  const state = useSetup(() => {
    const runtime = provideHarborRuntime();
    const {
      assessmentHistory,
      bootstrappedSession,
      deliveryContextState,
      errorMessage,
      instructorAssignmentCount,
      instructorAssignmentError,
      instructorRosterError,
      instructorRosterRows,
      launchActorLabel,
      loading,
      resultsOpsError,
      resultsOpsLoading,
      resultsOpsRows,
      selectedInstructorAssignmentId,
      selectedInstructorAssignmentTitle,
    } = runtime;
    const currentPage = ref<HarborPage>(readPageFromLocation());
    const operatorWorkspacePages = new Set<HarborPage>([
      "assessments",
      "analytics",
      "roster",
      "support",
      "institution",
      "manual-scoring",
      "lms",
      "results-ops",
      "launch",
    ]);

    const locationExam = () => new URL(window.location.href).searchParams.get("exam");
    if (examPages.has(window.location.pathname))
      selectedInstructorAssignmentId.value = locationExam() ?? "";

    watch(
      () => selectedInstructorAssignmentId.value,
      (id) => {
        if (!id || !examPages.has(window.location.pathname) || locationExam() === id) return;
        const next = examHref(window.location.href, window.location.pathname, id);
        if (locationExam()) window.history.pushState({}, "", next);
        else window.history.replaceState({}, "", next);
      },
    );

    function syncPageFromLocation(): void {
      currentPage.value = readPageFromLocation();
      const id = locationExam();
      if (
        id &&
        id !== selectedInstructorAssignmentId.value &&
        runtime.instructorAssignments.value.some((a) => a.assignmentId === id)
      )
        runtime.selectInstructorAssignment(id).catch(reportUiError);
    }

    function navigateTo(page: HarborPage, options?: { replace?: boolean }): void {
      currentPage.value = page;
      const href = examHref(
        window.location.href,
        PATH_BY_PAGE[page],
        selectedInstructorAssignmentId.value,
      );
      if (options?.replace) {
        window.history.replaceState({}, "", href);
        return;
      }
      window.history.pushState({}, "", href);
    }

    const pageSummary = computed(() => {
      if (loading.value) return "Loading";

      if (currentPage.value === "assessments") {
        if (instructorAssignmentError.value) return "Unavailable";
        return instructorAssignmentCount.value === 0
          ? "No delivery assignments"
          : `${instructorAssignmentCount.value} assignments`;
      }

      if (currentPage.value === "roster") {
        if (instructorRosterError.value) return "Unavailable";
        if (!selectedInstructorAssignmentId.value) return "Select assignment";
        return `${instructorRosterRows.value.length} learners`;
      }

      if (currentPage.value === "analytics") {
        if (instructorRosterError.value) return "Unavailable";
        if (!selectedInstructorAssignmentId.value) return "Select assignment";
        return `${instructorRosterRows.value.length} learner signals`;
      }

      if (currentPage.value === "manual-scoring") {
        if (!selectedInstructorAssignmentId.value) return "All assignments";
        return "Manual review";
      }

      if (currentPage.value === "results-ops") {
        if (resultsOpsLoading.value) return "Loading";
        if (resultsOpsError.value) return "Unavailable";
        return resultsOpsRows.value.length === 0
          ? "No open items"
          : `${resultsOpsRows.value.length} open item${resultsOpsRows.value.length === 1 ? "" : "s"}`;
      }

      if (currentPage.value === "lms") return "LTI evidence";
      if (errorMessage.value) return errorMessage.value;
      if (!bootstrappedSession.value) return "";
      return launchActorLabel.value;
    });

    const isOperatorWorkspace = computed(() => {
      if (operatorWorkspacePages.has(currentPage.value)) return true;
      return (
        currentPage.value === "history" &&
        selectedInstructorAssignmentId.value.length > 0 &&
        (!bootstrappedSession.value ||
          runtime.historyFocusAttemptId.value !== bootstrappedSession.value.payload.attemptId)
      );
    });
    const isSessionPage = computed(
      () =>
        currentPage.value === "session" ||
        (currentPage.value === "history" && !isOperatorWorkspace.value),
    );
    const railBrandContext = computed(() =>
      isOperatorWorkspace.value ? "Delivery workspace" : "Delivery",
    );
    const studentNavItems = computed<NavItem[]>(() => {
      const items = [createNavItem("home", "Home")];
      if (bootstrappedSession.value || currentPage.value === "session") {
        items.push(createNavItem("session", "Session"));
      }
      if (assessmentHistory.value || currentPage.value === "history") {
        items.push(createNavItem("history", "History"));
      }
      if (bootstrappedSession.value || currentPage.value === "details") {
        items.push(createNavItem("details", "Timing & Rules"));
      }
      return items;
    });
    const support = ref(false);
    const institution = ref({
      coordinate: false,
      manage: false,
      annual: false,
      accreditation: false,
    });
    watch(
      () => isOperatorWorkspace.value,
      (active) => {
        if (active)
          void deskRequest<{ authorized: boolean }>({ action: "access" }).then(
            (v) => {
              support.value = v.authorized;
            },
            () => {
              support.value = false;
            },
          );
        if (active)
          void institutionAccess().then(
            (value) => {
              institution.value = value;
            },
            () => {
              institution.value = {
                coordinate: false,
                manage: false,
                annual: false,
                accreditation: false,
              };
            },
          );
      },
      { immediate: true },
    );
    const operatorPrimaryNavItems = computed<NavItem[]>(() => {
      const items = [createNavItem("assessments", "Delivery assignments")];
      if (selectedInstructorAssignmentId.value || currentPage.value === "roster") {
        items.push(createNavItem("roster", "Roster"));
      }
      if (selectedInstructorAssignmentId.value || currentPage.value === "analytics") {
        items.push(createNavItem("analytics", "Analytics"));
      }
      if (selectedInstructorAssignmentId.value || currentPage.value === "manual-scoring") {
        items.push(createNavItem("manual-scoring", "Manual scoring"));
      }
      if (
        institution.value.coordinate ||
        institution.value.manage ||
        institution.value.annual ||
        institution.value.accreditation ||
        currentPage.value === "institution"
      )
        items.push(createNavItem("institution", "Institution"));
      items.push(createNavItem("lms", "LMS"));
      items.push(createNavItem("results-ops", "Results"));
      if (support.value || currentPage.value === "support")
        items.push(createNavItem("support", "Support desk"));
      items.push(createNavItem("launch", "Launch"));
      return items;
    });
    const operatorSecondaryNavItems = computed<NavItem[]>(() => {
      const items = [createNavItem("home", "Home")];
      if (bootstrappedSession.value || currentPage.value === "session") {
        items.push(createNavItem("session", "Session"));
      }
      if (currentPage.value === "history") items.push(createNavItem("history", "History"));
      return items;
    });
    const railStatusLabel = computed(() => {
      if (isOperatorWorkspace.value) {
        if (currentPage.value === "results-ops") return "Results";
        if (currentPage.value === "support") return "Support desk";
        if (currentPage.value === "institution") return "Institution";
        if (currentPage.value === "manual-scoring") return "Manual scoring";
        if (currentPage.value === "analytics") return "Analytics";
        if (currentPage.value === "lms") return "LMS";
        if (selectedInstructorAssignmentId.value) return selectedInstructorAssignmentTitle.value;
        return "Instructor";
      }
      if (currentPage.value === "history") return "History";
      if (bootstrappedSession.value) return "In progress";
      return "";
    });
    const showRailStatus = computed(
      () =>
        isOperatorWorkspace.value ||
        currentPage.value === "history" ||
        Boolean(bootstrappedSession.value) ||
        Boolean(errorMessage.value) ||
        loading.value,
    );
    const shouldShowDeliveryContextBanner = computed(() => {
      if (!deliveryContextState.value) return false;
      if (!deliveryContextState.value.allowed) return true;
      return (
        deliveryContextState.value.mode === "iframe" ||
        deliveryContextState.value.secureBrowserRequired ||
        deliveryContextState.value.secureBrowserPresent
      );
    });

    watch(
      () => bootstrappedSession.value?.payload.attemptId,
      (attemptId, previousAttemptId) => {
        if (attemptId && attemptId !== previousAttemptId && currentPage.value !== "session") {
          navigateTo("session", { replace: true });
        }
      },
    );

    onMounted(() => {
      window.addEventListener("popstate", syncPageFromLocation);
      if (
        window.location.pathname === "/assignments" ||
        (window.location.pathname === "/launch" && currentPage.value === "assessments")
      ) {
        navigateTo("assessments", { replace: true });
      }
    });

    onBeforeUnmount(() => {
      window.removeEventListener("popstate", syncPageFromLocation);
    });

    return {
      currentPage,
      isOperatorWorkspace,
      isSessionPage,
      navigateTo,
      operatorPrimaryNavItems,
      operatorSecondaryNavItems,
      pageSummary,
      railBrandContext,
      railStatusLabel,
      shouldShowDeliveryContextBanner,
      showRailStatus,
      studentNavItems,
      runtime,
    };
  });

  const {
    deliveryContextBlockedMessage,
    deliveryContextState,
    deliveryContextStatusLabel,
    deliveryContextSupportLabel,
    bootstrappedSession,
    entryMode,
    policyState,
  } = state.runtime;

  const [menu, setMenu] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  function closeMenu() {
    setMenu(false);
    toggle.current?.focus();
  }
  const primaryNav: NavItem[] = state.isOperatorWorkspace.value
    ? state.operatorPrimaryNavItems.value
    : state.studentNavItems.value;

  return (
    <main
      class={`app-shell${state.isSessionPage.value ? " app-shell--session" : ""}`}
      data-testid="harbor-shell"
      data-page={state.currentPage.value}
      data-workspace={state.isOperatorWorkspace.value ? "instructor" : "student"}
      data-launch-mode={entryMode.value}
    >
      {!state.isSessionPage.value && (
        <aside
          class="app-rail"
          onKeyDown={(e) => {
            if (menu && e.key === "Escape") {
              e.preventDefault();
              closeMenu();
            }
          }}
        >
          <div class="rail-brand">
            <strong class="brand-mark brand-mark--qflow">
              <span>QFlow</span>
              <span>Learn</span>
            </strong>
            {state.isOperatorWorkspace.value && (
              <button
                class="rail-toggle"
                type="button"
                ref={toggle}
                aria-expanded={menu}
                aria-controls="workspace-navigation"
                onClick={() => setMenu(!menu)}
              >
                {menu ? "Close menu" : "Menu"}
              </button>
            )}
            <span class="brand-context">{state.railBrandContext.value}</span>
          </div>

          <div class="rail-groups" id="workspace-navigation" data-expanded={menu}>
            <section class="rail-group">
              <p class="rail-kicker">{state.isOperatorWorkspace.value ? "Workspace" : "Student"}</p>
              <nav class="rail-nav" aria-label="QFlowLearn Delivery">
                {primaryNav.map((item) => (
                  <NavLink
                    key={item.id}
                    item={item}
                    activePage={state.currentPage.value}
                    navigateTo={(page) => {
                      if (menu) closeMenu();
                      state.navigateTo(page);
                    }}
                  />
                ))}
              </nav>
            </section>

            {state.isOperatorWorkspace.value ? (
              <section class="rail-group rail-group--secondary">
                <p class="rail-kicker">Student</p>
                <nav class="rail-nav" aria-label="Student navigation">
                  {state.operatorSecondaryNavItems.value.map((item) => (
                    <NavLink
                      key={item.id}
                      item={item}
                      activePage={state.currentPage.value}
                      navigateTo={(page) => {
                        if (menu) closeMenu();
                        state.navigateTo(page);
                      }}
                      secondary
                    />
                  ))}
                </nav>
              </section>
            ) : (
              !bootstrappedSession.value &&
              state.currentPage.value === "home" && (
                <section class="rail-group rail-group--secondary">
                  <p class="rail-kicker">Instructor</p>
                  <nav class="rail-nav" aria-label="Instructor workspace entry">
                    <a
                      href={buildPageHref("assessments")}
                      data-testid="nav-link-assessments"
                      class="rail-link rail-link--secondary"
                      onClick={(event) => {
                        event.preventDefault();
                        state.navigateTo("assessments");
                      }}
                    >
                      <strong>Instructor workspace</strong>
                    </a>
                  </nav>
                </section>
              )
            )}
          </div>

          {state.showRailStatus.value && (
            <section class="rail-status">
              <strong>{state.railStatusLabel.value}</strong>
              {state.pageSummary.value && <p>{state.pageSummary.value}</p>}
            </section>
          )}
        </aside>
      )}

      <section class={`app-main${state.isSessionPage.value ? " app-main--session" : ""}`}>
        {["analytics", "roster", "manual-scoring"].includes(state.currentPage.value) &&
          state.runtime.instructorAssignments.value.length > 0 && (
            <label class="field exam-context">
              <span>Exam assignment</span>
              <select
                data-testid="exam-context"
                value={state.runtime.selectedInstructorAssignmentId.value}
                disabled={state.runtime.instructorAssignmentLoading.value}
                onChange={(event) =>
                  void state.runtime
                    .selectInstructorAssignment(event.currentTarget.value)
                    .catch(reportUiError)
                }
              >
                <option value="" disabled>
                  Choose an assignment
                </option>
                {state.runtime.instructorAssignments.value.map((a) => (
                  <option key={a.assignmentId} value={a.assignmentId}>
                    {a.title} · {a.status}
                    {a.availableFrom ? " · " + new Date(a.availableFrom).toLocaleDateString() : ""}
                    {state.runtime.instructorAssignments.value.some(
                      (b) => a.title === b.title && b.assignmentId !== a.assignmentId,
                    )
                      ? " · " + a.assignmentId
                      : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
        {deliveryContextState.value && state.shouldShowDeliveryContextBanner.value && (
          <section class="context-banner" data-blocked={!deliveryContextState.value.allowed}>
            <div class="context-copy">
              <strong data-testid="delivery-context-status">
                {deliveryContextStatusLabel.value}
              </strong>
              <p>{deliveryContextSupportLabel.value}</p>
            </div>
            {!deliveryContextState.value.allowed && (
              <div class="blocked-banner" data-testid="delivery-context-blocked" role="alert">
                <strong>Launch blocked</strong>
                <p>{deliveryContextBlockedMessage.value}</p>
              </div>
            )}
          </section>
        )}

        {bootstrappedSession.value && policyState.value.operatorMessage && (
          <div
            class="operator-banner"
            data-level={policyState.value.operatorMessage.level}
            data-testid="operator-message-banner"
            role="status"
            aria-live="polite"
          >
            <strong>{policyState.value.operatorMessage.title}</strong>
            <p>{policyState.value.operatorMessage.body}</p>
          </div>
        )}

        <section class={`page-frame${state.isSessionPage.value ? " page-frame--session" : ""}`}>
          {["roster", "analytics", "manual-scoring"].includes(state.currentPage.value) &&
          state.runtime.instructorAssignmentLoading.value ? (
            <p role="status">Loading assignment…</p>
          ) : ["roster", "analytics", "manual-scoring"].includes(state.currentPage.value) &&
            state.runtime.instructorAssignmentError.value &&
            !state.runtime.selectedInstructorAssignment.value ? (
            <p role="alert">{state.runtime.instructorAssignmentError.value}</p>
          ) : state.currentPage.value === "history" && !state.isOperatorWorkspace.value ? (
            <StudentResults navigateTo={state.navigateTo} />
          ) : (
            renderPage(state.currentPage.value, state.navigateTo)
          )}
        </section>
      </section>
    </main>
  );
}

function NavLink(props: {
  item: NavItem;
  activePage: HarborPage;
  navigateTo: (page: HarborPage) => void;
  secondary?: boolean;
}) {
  return (
    <a
      href={buildPageHref(props.item.id)}
      data-testid={`nav-link-${props.item.id}`}
      aria-current={props.activePage === props.item.id ? "page" : undefined}
      data-active={props.activePage === props.item.id}
      class={`rail-link${props.secondary ? " rail-link--secondary" : ""}`}
      onClick={(event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        props.navigateTo(props.item.id);
      }}
    >
      <strong>{props.item.label}</strong>
    </a>
  );
}

function renderPage(
  page: HarborPage,
  navigateTo: (page: HarborPage, options?: { replace?: boolean }) => void,
) {
  if (page === "home") return <HarborHomePage navigateTo={navigateTo} />;
  if (page === "assessments") return <HarborInstructorAssessmentsPage navigateTo={navigateTo} />;
  if (page === "analytics") return <HarborInstructorAnalyticsPage navigateTo={navigateTo} />;
  if (page === "support") return <SupportDesk />;
  if (page === "institution") return <InstitutionPage />;
  if (page === "manual-scoring") return <HarborManualScoringPage />;
  if (page === "roster") return <HarborInstructorRosterPage navigateTo={navigateTo} />;
  if (page === "lms") return <HarborInstructorLmsPage />;
  if (page === "results-ops") return <HarborResultsOpsPage navigateTo={navigateTo} />;
  if (page === "launch") return <HarborLaunchPage navigateTo={navigateTo} />;
  if (page === "session") return <HarborSessionPage navigateTo={navigateTo} />;
  if (page === "history") return <HarborHistoryPage navigateTo={navigateTo} />;
  if (page === "login") return <HarborPasswordAuthPage mode="login" navigateTo={navigateTo} />;
  if (page === "forgot-password") {
    return <HarborPasswordAuthPage mode="forgot" navigateTo={navigateTo} />;
  }
  if (page === "reset-password") {
    return <HarborPasswordAuthPage mode="reset" navigateTo={navigateTo} />;
  }
  return <HarborDetailsPage navigateTo={navigateTo} />;
}
