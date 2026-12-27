# Exam day

Apply D1 migration 0068 before deploying the worker. Open **Institution → Exam day** as a campus administrator or delegated exam coordinator. Coordinators see only their published assignments. The campus is the current tenant. School comes from the host offering. Choose the sitting date in the published room's time zone.

## Run a shift

1. Start with **Live and upcoming**. Closed sittings with unfinished work stay visible. Choose **Start due** to locate a sign-in delay. A permitted late arrival stays off that list until the last start. Silence alone never records an absence.
2. Open the room and acknowledge an incident with an owner and next action. Link affected cases. Support access is checked separately. Resolving a room incident records recovery in those histories and leaves individual resolution to the desk.
3. Preview the room and recipients. Updates go to the assigned supervisors' in-app Supervision inbox. Check for acknowledgment. Call the staffed desk if a supervisor is unavailable or fails to respond. There is no email or SMS delivery.
4. Check interrupted contact. A signal older than 45 seconds can be stale. A reported loss, planned break, prepared offline device and replacement awaiting contact have distinct states. Check the device before declaring a loss. Use the existing authorized controls for timing, transfers and collection.
5. Assign outstanding work. Room coverage fills unowned seats without pending finishes. Name the person holding each pending device individually. Use **Shift and closeout** for the entire authorized day, regardless of the selected filter. A different lead with access to all included exams accepts the handoff.

The page requests a refresh every 15 seconds. Offline, on refresh failure or with data over 35 seconds old, writes pause. Keep the page open and download the last available handoff. Protect this JSON as a student record even though it uses identifiers. Reconcile against a fresh roster on reconnection.

## Reconcile

Count each person once across the day and each scheduled seat once per sitting. Accepted, absent, deferred, voided and unresolved seats sum to the expected roster. Unresolved includes unstarted and in-progress seats. Flags overlap. An accepted submission can still need support. A local finish needs a server receipt. Grading and campus return have separate indicators.

Only administrators can record an already authorized deferral or void using its decision ID. The record does not grant a deferral, change an attempt or alter grades. Follow the original and makeup assignment IDs across dates. Save another closeout after late evidence arrives. Earlier editions remain downloadable within their original scope.

## Local demonstration and rehearsal

Run `pnpm exec vitest run --reporter=verbose workers/runtime/test/exam-day.spec.ts` for the synthetic twelve-exam fixture. Expect 1,200 seats, 1,199 people, 17 starts due (14 in one room), four interruptions, two cases and three pending finishes. The overlap leaves 25 flagged seats. The logged duration covers a local worker read including the roster.

Run `CI=true pnpm exec playwright test --config playwright.staff.config.ts exam-day.spec.ts` for a separate narrow-screen keyboard demonstration. It records time to a focused roster and the wait for an automatic update. For an institutional demonstration repeat the shift with two leads and a room supervisor, then compare the two closeouts around a late receipt.

These are isolated functional checks. Before making capacity claims, repeat in an approved #21 environment within its load and recovery limits. Record concurrent staff, seat count, update age and drill-down latency distributions during normal operation and recovery.
