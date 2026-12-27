# Research reports

Apply D1 migration 0069. Open **Analytics → Competency evidence → Annual review → Research reports**. Select a saved question or create one from the annual review settings. Use a committee-safe title and reference IDs. They appear in the files.

## Compare populations

Choose two to ten periods. Use non-overlapping dates for the same program. Select another program in a comparison period to look across programs. The program section and cohort must retain active historical memberships to reproduce a historical population in a fresh preview. Review exclusions, transfer dates and withdrawals before publishing. The report reads current memberships. It cannot reconstruct past enrollment from deleted rosters.

Each program member counts once in a period. Course targets overlap. One cross-listed assignment counts once. Missing evidence includes pending work, no mapped score and fewer than the required number of scored items. Zero earned on a positive maximum is scored evidence. The annual and research views share the released-evidence calculation. Best selects by whole-exam percentage before pooling mapped points. An eligible published makeup takes precedence.

Expand a period to inspect course and exam rows. Open **Department activity** for submissions and release times. Review elapsed hours separately from staffing estimates. The clock uses finalization and the last manual release, without pending results. It cannot measure when a student first saw a score.

Question history uses the published QTI item identifier for continuity. Preserve it across revisions. Reused identifiers can describe unrelated items, so inspect assignment, placement and version before comparing. Missing identifiers stay version-local. Separate versions flag a possible key or content change even when only the form changed. Statistics stay separate. Frequency counts represent anonymous response patterns for choice interactions. They cannot identify the correct option. Imported summary statistics do not contribute observations.

## Publish and reproduce

Refresh to see changes since the last edition. Publishing saves the exact ZIP and the aggregate snapshot. Editing creates a new question. The saved method includes the disclosure threshold, one-decimal rate convention, score basis and attempt policy. Save a new question after a method or policy change. Earlier files stay available under current scope and an equal or less restrictive minimum. Apply the institution's approved retention process to snapshots, packets and local copies. No automatic expiry is assumed.

1. Verify each file against the SHA-256 and data row counts in `manifest.json`. Use UTF-8 CSV with a header and quoted fields. Import empty numeric cells as SQL NULL.
2. Load `periods.csv` and `attainment.csv` as tables named after their stems. Run the join in `dictionary.json`. Compare program rows with `committee.html`. Course rows overlap and must never be summed.
3. Join history to sources on period and assignment. Compare the fingerprints, sample sizes and warnings in `report.html`. Check the predecessor ID before attributing a difference to a correction.
4. For the institutional demonstration, give a second analyst only the two authorized archives. Expect 160/200 and 162/180 with 180/200 coverage in the original. The correction should yield 165/180 or 91.7%. Record differences and missing data before accepting the reproduction.

Suppression applies to the whole period if an attainment cell or its complement is too small. Related activity and history disappear too. Small item exposure groups withhold companion exposures. Missing statistics are never imputed as zero.

## Delivery and authorization

Daily delivery uses the existing worker schedule. The first tick at or after the selected local hour publishes a new aggregate edition. The owner can pause it. A failed run pauses delivery and displays an in-app alert and run log. Tenant-wide reviewers can see failure notices even when the owner has lost access.

The owner's archive is the default destination. To approve another internal inbox, provision its tenant, staff learner ID and label in `research_destinations`. Both people need current results access for all included programs and cohorts. Removing destination approval blocks further receipt and download through that inbox. No external messaging provider is required.

Restricted record downloads require a separate `research_identifiers` grant per tenant, actor and program with a future UTC expiry. They contain learner and selected result identifiers for reportable periods. They are never part of scheduled files. Remove the row to revoke. Keep downloaded records under the institution's controls.
