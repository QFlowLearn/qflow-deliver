import { RESULT_OVERDUE_MS } from "@harbor/attempt-protocol";
import { reportUiError } from "@/lib/ui-errors";
import { computed, onBeforeUnmount, onMounted, ref, useSetup } from "@/lib/preact-reactivity";
import type { HarborPage } from "@/App";
import { useHarborRuntime } from "@/lib/harbor-runtime";
import type { RuntimeResultsOpsRow } from "@/lib/runtime-session";

export default function HarborResultsOpsPage(_props: { navigateTo: (page: HarborPage) => void }) {
  const {
    refreshResultsOps,
    requestResultsOpsRetry,
    resultsOpsBusyAttemptId,
    resultsOpsError,
    resultsOpsFilterOptions,
    resultsOpsLoading,
    resultsOpsRows,
    resultsOpsSummary,
  } = useHarborRuntime();

  const state = useSetup(() => {
    const selectedTenantId = ref("");
    const selectedAssignmentId = ref("");
    const selectedStatus = ref<"all" | "pending" | "failed" | "overdue">("all");
    const checkedAt = ref(Date.now());
    const overdue = (row: RuntimeResultsOpsRow) =>
      waitMs(row, checkedAt.value) >= RESULT_OVERDUE_MS;
    const failedCount = computed(() => resultsOpsRows.value.filter(isFailed).length);
    const overdueCount = computed(() => resultsOpsRows.value.filter(overdue).length);
    const scoresWaiting = computed(
      () => resultsOpsRows.value.filter((row) => row.finalization.status === "pending").length,
    );
    const exportsWaiting = computed(
      () => resultsOpsRows.value.filter((row) => row.export?.status === "pending").length,
    );

    const assignmentOptions = computed(() =>
      resultsOpsFilterOptions.value.assignments.filter(
        (assignment) => !selectedTenantId.value || assignment.tenantId === selectedTenantId.value,
      ),
    );

    const prioritizedRows = computed(() =>
      resultsOpsRows.value
        .filter((row) => {
          switch (selectedStatus.value) {
            case "failed":
              return isFailed(row);
            case "pending":
              return row.finalization.status === "pending" || row.export?.status === "pending";
            case "overdue":
              return overdue(row);
            default:
              return true;
          }
        })
        .sort(
          (a, b) =>
            Number(isFailed(b)) - Number(isFailed(a)) ||
            waitMs(b, checkedAt.value) - waitMs(a, checkedAt.value),
        ),
    );

    let timer: ReturnType<typeof setInterval>;
    onMounted(() => {
      timer = setInterval(() => {
        if (!document.hidden && !resultsOpsLoading.value && !resultsOpsBusyAttemptId.value) {
          refreshFilteredResults().catch(reportUiError);
        }
      }, 60_000);
      return refreshFilteredResults();
    });
    onBeforeUnmount(() => clearInterval(timer));

    async function refreshFilteredResults(): Promise<void> {
      await refreshResultsOps({
        tenantId: selectedTenantId.value || undefined,
        assignmentId: selectedAssignmentId.value || undefined,
      });
      if (!resultsOpsError.value) checkedAt.value = Date.now();
    }

    async function selectTenant(): Promise<void> {
      selectedAssignmentId.value = "";
      await refreshFilteredResults();
    }

    function clearFilters(): void {
      selectedTenantId.value = "";
      selectedAssignmentId.value = "";
      selectedStatus.value = "all";
      refreshFilteredResults().catch(reportUiError);
    }

    return {
      assignmentOptions,
      clearFilters,
      failedCount,
      overdueCount,
      scoresWaiting,
      exportsWaiting,
      overdue,
      checkedAt,
      prioritizedRows,
      refreshFilteredResults,
      selectTenant,
      selectedAssignmentId,
      selectedStatus,
      selectedTenantId,
    };
  });

  return (
    <section class="results-ops-page" data-testid="results-ops-page">
      <section class="results-ops-hero">
        <div>
          <h1 data-testid="results-ops-page-title">Score processing</h1>
          {!resultsOpsError.value && (
            <>
              {!resultsOpsLoading.value && (
                <p class="context-line" data-testid="processing-checkpoint">
                  Updated {new Date(state.checkedAt.value).toLocaleTimeString()}
                  {resultsOpsRows.value.length > 0 && (
                    <> · {resultsOpsRows.value.length} awaiting resolution</>
                  )}
                </p>
              )}
              <div class="detail-summary">
                <span class="summary-pill">
                  <strong>{state.scoresWaiting.value}</strong> pending scores
                </span>
                <span class="summary-pill">
                  <strong>{state.exportsWaiting.value}</strong> pending exports
                </span>
                <span class="summary-pill" data-testid="results-ops-resend-summary">
                  <strong>{resultsOpsSummary.value.exports.retryCompleteCount}</strong> completed
                  retry exports
                </span>
              </div>
            </>
          )}
        </div>

        <div class="hero-actions">
          <a class="secondary-action" href="/support">
            Support desk
          </a>
          <button
            class="primary-action"
            type="button"
            data-testid="results-ops-refresh-button"
            disabled={resultsOpsLoading.value}
            onClick={() => void state.refreshFilteredResults()}
          >
            {resultsOpsLoading.value ? "Refreshing" : "Refresh"}
          </button>
        </div>

        {!resultsOpsError.value &&
          (state.failedCount.value > 0 || state.overdueCount.value > 0) && (
            <div class="processing-alert" role="alert">
              <strong>Needs attention</strong>
              <span>{state.failedCount.value} failed</span>
              <span>{state.overdueCount.value} waiting at least 1 minute</span>
            </div>
          )}

        <div class="results-ops-filters">
          <label class="filter-control">
            <span>Tenant</span>
            <select
              value={state.selectedTenantId.value}
              data-testid="results-ops-filter-tenant"
              onChange={(event) => {
                state.selectedTenantId.value = event.currentTarget.value;
                state.selectTenant().catch(reportUiError);
              }}
            >
              <option value="">All tenants</option>
              {resultsOpsFilterOptions.value.tenants.map((tenant) => (
                <option key={tenant.tenantId} value={tenant.tenantId}>
                  {tenant.tenantId} ({tenant.rowCount})
                </option>
              ))}
            </select>
          </label>

          <label class="filter-control">
            <span>Assessment</span>
            <select
              value={state.selectedAssignmentId.value}
              data-testid="results-ops-filter-assessment"
              onChange={(event) => {
                state.selectedAssignmentId.value = event.currentTarget.value;
                state.refreshFilteredResults().catch(reportUiError);
              }}
            >
              <option value="">All assessments</option>
              {state.assignmentOptions.value.map((assignment) => (
                <option key={assignment.assignmentId} value={assignment.assignmentId}>
                  {assignment.title} ({assignment.rowCount})
                </option>
              ))}
            </select>
          </label>

          <label class="filter-control">
            <span>Status</span>
            <select
              value={state.selectedStatus.value}
              data-testid="results-ops-filter-status"
              onChange={(event) => {
                state.selectedStatus.value = event.currentTarget.value as
                  | "all"
                  | "pending"
                  | "overdue"
                  | "failed";
              }}
            >
              <option value="all">All statuses</option>
              <option value="failed">Failed</option>
              <option value="pending">Pending</option>
              <option value="overdue">Overdue</option>
            </select>
          </label>

          <button
            class="secondary-action"
            type="button"
            data-testid="results-ops-clear-filters"
            onClick={state.clearFilters}
          >
            Clear
          </button>
        </div>
      </section>

      {resultsOpsError.value ? (
        <section class="results-ops-empty results-ops-empty--error" role="alert">
          <strong>Results unavailable</strong>
          <p>{resultsOpsError.value}</p>
        </section>
      ) : resultsOpsLoading.value && state.prioritizedRows.value.length === 0 ? (
        <section class="results-ops-empty">
          <strong>Loading</strong>
        </section>
      ) : state.prioritizedRows.value.length === 0 ? (
        <section class="results-ops-empty">
          <strong>{resultsOpsRows.value.length ? "No matching results" : "All clear"}</strong>
        </section>
      ) : (
        <section class="results-ops-list">
          {state.prioritizedRows.value.map((row) => (
            <article
              key={row.attemptId}
              class="results-ops-row"
              data-scope={readPrimaryScope(row)}
              data-status={row.finalization.status}
              data-export-status={row.export?.status ?? "none"}
              data-testid={`results-ops-row-${row.attemptId}`}
            >
              <div class="row-main">
                <div class="row-heading">
                  <div>
                    <h2>{formatRowHeading(row)}</h2>
                    <p class="context-line" data-testid={`results-ops-context-${row.attemptId}`}>
                      {formatContextLine(row)}
                      {row.sittingName && " · " + row.sittingName} ·{" "}
                      {row.finalization.status === "complete"
                        ? "Submission received · Export " + row.export?.status
                        : "Submission received · Scoring " + row.finalization.status}
                    </p>
                  </div>

                  <div class="row-badges">
                    {state.overdue(row) && (
                      <span class="status-pill" data-tone="failed">
                        Waiting {formatWait(waitMs(row, state.checkedAt.value))}
                      </span>
                    )}
                    <span class="status-pill" data-tone={row.finalization.status}>
                      Finalization {formatStatus(row.finalization.status)}
                    </span>
                    <span class="status-pill" data-tone={row.export?.status ?? "none"}>
                      Export {row.export ? formatStatus(row.export.status) : "not created"}
                    </span>
                  </div>
                </div>

                <p class="row-copy">{readSummaryLabel(row)}</p>
                <p class="meta-line">
                  {formatScore(row)} · updated{" "}
                  {formatTimestamp(row.export?.updatedAt ?? row.finalization.updatedAt)}
                </p>
              </div>

              <aside class="row-side">
                <div class="side-card">
                  <p class="meta-line">{formatLatestRemediation(row)}</p>
                  {canRetry(row) ? (
                    <button
                      class="primary-action row-action"
                      type="button"
                      data-testid={`retry-button-${row.attemptId}`}
                      disabled={resultsOpsBusyAttemptId.value === row.attemptId}
                      onClick={() => void retryRow(row)}
                    >
                      {resultsOpsBusyAttemptId.value === row.attemptId
                        ? "Retrying..."
                        : buildRetryLabel(row)}
                    </button>
                  ) : (
                    <p class="meta-line">
                      {row.remediation.latestRequest?.status === "pending"
                        ? "Retry in progress"
                        : state.overdue(row)
                          ? "Processing delayed"
                          : "No action needed"}
                    </p>
                  )}
                </div>
              </aside>
            </article>
          ))}
        </section>
      )}
    </section>
  );

  async function retryRow(row: RuntimeResultsOpsRow): Promise<void> {
    await requestResultsOpsRetry({
      attemptId: row.attemptId,
      scope: readPrimaryScope(row),
      reason: buildRetryReason(row),
    });
  }
}

function isFailed(row: RuntimeResultsOpsRow) {
  return row.finalization.status === "failed" || row.export?.status === "failed";
}

function waitMs(row: RuntimeResultsOpsRow, now: number) {
  const since =
    row.finalization.status === "pending"
      ? row.finalization.submittedAt
      : row.export?.status === "pending"
        ? row.export.updatedAt
        : null;
  return since ? Math.max(0, now - Date.parse(since)) : 0;
}

function formatWait(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return minutes + " min";
  if (minutes < 1440) return Math.floor(minutes / 60) + " h " + (minutes % 60) + " min";
  return Math.floor(minutes / 1440) + " d " + (Math.floor(minutes / 60) % 24) + " h";
}

function readPrimaryScope(row: RuntimeResultsOpsRow): "result-finalization" | "result-export" {
  if (row.finalization.status !== "complete") return "result-finalization";
  return "result-export";
}

function formatStatus(value: string): string {
  return value.replaceAll("-", " ").replaceAll("_", " ");
}

function formatTimestamp(value: string | null): string {
  return value ? new Date(value).toLocaleString() : "Not yet";
}

function formatScore(row: RuntimeResultsOpsRow): string {
  if (!row.result) return "Score pending";
  return `${row.result.totalScore ?? "?"} / ${row.result.maxScore ?? "?"}`;
}

function formatRowHeading(row: RuntimeResultsOpsRow): string {
  return `Submitted ${formatTimestamp(row.finalization.submittedAt)}`;
}

function formatContextLine(row: RuntimeResultsOpsRow): string {
  const assignment = row.context.assignmentTitle
    ? `${row.context.assignmentTitle} (${row.assignmentId})`
    : "Unassigned delivery";

  return `${row.context.tenantId} · ${assignment} · ${row.context.assessmentTitle}`;
}

function readSummaryLabel(row: RuntimeResultsOpsRow): string {
  const scope = readPrimaryScope(row);

  if (scope === "result-finalization") {
    return row.finalization.errorMessage ?? "Score processing is still pending.";
  }

  return row.export?.errorMessage ?? `Export ${row.export?.format ?? "artifact"} is still pending.`;
}

function canRetry(row: RuntimeResultsOpsRow): boolean {
  const scope = readPrimaryScope(row);

  if (row.remediation.latestRequest?.status === "pending") return false;
  if (scope === "result-finalization") return row.finalization.status === "failed";
  return row.export?.status === "failed";
}

function buildRetryLabel(row: RuntimeResultsOpsRow): string {
  return readPrimaryScope(row) === "result-finalization" ? "Retry Finalization" : "Retry Export";
}

function buildRetryReason(row: RuntimeResultsOpsRow): string {
  return readPrimaryScope(row) === "result-finalization"
    ? "Retry failed result finalization"
    : "Retry failed result export";
}

function formatLatestRemediation(row: RuntimeResultsOpsRow): string {
  const latest = row.remediation.latestRequest;
  if (!latest) return "No resend activity";
  return `${formatStatus(latest.scope)} ${formatStatus(latest.status)} · ${formatTimestamp(latest.requestedAt)}`;
}
