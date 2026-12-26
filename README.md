# QFlow Deliver

See [Accessibility qualification](docs/accessibility.md) for the review matrix, private practice referrals and outstanding independent checks.

See [Exam-day support](docs/support.md) for scoped intake, room incidents, shift handoffs and practice.

See [Institution administration](docs/institution.md) for school setup, delegated access, exam defaults and rollover.

See [Accreditation register](docs/accreditation.md) for framework imports, evidence review, corrective actions and external indexes.

See [Annual accreditation review](docs/annual-review.md) for program measures and approved committee packets.

See [Program advising](docs/advising.md) for cohort setup, rules and student follow-up.

See the [Constructor Proctor pilot guide](docs/constructor-proctor.md) for remote sitting setup and sandbox qualification.

QFlow Deliver is an open-source assessment delivery platform built on Cloudflare Workers. Workers handle incoming requests across Cloudflare’s network. Each learner attempt has its own coordinator that stores answers, tracks time, and accepts submissions.

Assessment traffic often arrives in bursts. A cohort starts together, saves answers during a timed session, and finishes near the same deadline. Deliver saves learner work before it confirms success. Reporting, exports, and learning management system (LMS) updates run separately, so learners can receive confirmation while that work is still pending.

Use [QFlow Author](https://github.com/QFlowLearn/qflow-author), or import Question and Test Interoperability (QTI) packages from another authoring system. The independent [QTI library](https://github.com/QFlowLearn/qti3) renders items and processes responses.

## Recovering an interrupted exam

The [managed Chromium rehearsal](docs/continuation.md) adds opt-in fixed-form preparation after a connected start. It requires independent review before a high-stakes pilot. The following guidance applies to standard delivery.

Start or reopen the exam online. Open **Save and recovery** for question numbers, the latest server receipt, the deadline and a help reference. A checkpoint records the state of a question, including a cleared answer. It does not imply a correct or complete answer.

| Situation                   | What to do                                                                                                                                                                                                                                                           |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Brief disconnect            | Keep the tab open. Responses are journaled in this browser. Use Next only for questions listed as available offline. Reconnect here and wait for server confirmation. Use Retry if the network recovers without a browser connection event.                          |
| Extended outage             | Contact the invigilator with the help reference. The exam clock continues. Finish remains pending until acknowledged. The server applies the deadline and any configured grace period. Late evidence goes to staff for review and does not change a submitted score. |
| Closed tab or browser       | Reconnect and reopen the session in the same browser profile with site data intact. The browser replays pending events. After a crash allow the previous tab’s activity marker to expire. Do not clear site data.                                                    |
| Storage unavailable or full | Keep the current tab open and contact staff. A failed journal write cannot be confirmed. If only the restart cache failed, online saves can still be confirmed. A restart may lose local work.                                                                       |
| Device lost                 | Have staff verify identity under institutional procedure. Open the same exam on a compliant replacement and give staff the replacement code privately. Only server-confirmed work can be restored. Review answers before continuing.                                 |

For free navigation, the tab can hold up to five consecutive upcoming self-contained choice, text-entry or extended-text questions in memory. It stops at unsupported content. Offline movement is forward only. Assets, external resources, adaptive turns, individual submissions, timed items or sections, grouped or staged material, linear navigation and secure-browser sessions need a connection to advance. Already displayed content may remain visible. Reloading, downloading a whole exam for offline use and starting offline are unsupported.

In **Supervise exam**, inspect **Receipts** and the last contact before authorizing a transfer. Pending counts are last reported updates, including navigation. A disconnected device can have additional unknown work. Record the reason and verify the student’s identity. Transfer revokes the original device’s write access and retains the form, timing, adjustments and accommodations. Any time extension requires a separate decision. Compare the replacement receipt and the administration record. For late work, open a Submission incident for the learner, review evidence under institutional procedures, and record the disposition. Resolving the incident acknowledges review without changing grades.

## Why edge workers fit assessment delivery

[Cloudflare Workers](https://developers.cloudflare.com/workers/reference/how-workers-works/) distribute HTTP request handling across Cloudflare’s network. Cloudflare manages the compute capacity as traffic changes.

Each request for an attempt goes to that attempt’s [Durable Object](https://developers.cloudflare.com/durable-objects/concepts/what-are-durable-objects/): a coordinator with persistent storage. The coordinator stores accepted responses and applies timing and access policies. Different attempts have separate coordinators; requests for the same attempt reach the same coordinator.

This model addresses common delivery conditions:

| Delivery condition                               | How Deliver handles it                                                                                                                                             |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Many learners start or finish together           | Workers handle incoming requests, and each attempt has its own coordinator.                                                                                        |
| A learner saves an answer                        | The coordinator saves the updated state, a confirmation receipt, and a record of pending background work in one transaction. It then returns the receipt.          |
| A connection drops and the browser retries       | Each event has an idempotency key: an identifier that prevents duplicate processing. If the event was already accepted, the coordinator returns its saved receipt. |
| A learner closes the tab or loses the connection | The coordinator tracks time and uses server-side alarms to enforce deadlines.                                                                                      |
| Reporting or result processing is delayed        | The coordinator keeps an outbox of pending work and retries delivery. Queues process submissions and exports separately from saving learner responses.             |

## How an answer is saved

1. The browser saves the response event in its local journal and sends it with an idempotency key.
2. A Worker checks the request and routes it to the attempt’s coordinator.
3. The coordinator checks the attempt’s state and policy. It saves the accepted state, receipt, and outbox entry in one transaction.
4. The browser receives the receipt and marks the response as confirmed by the server.
5. The outbox copies accepted events into D1 for reporting and further processing. Separate jobs finalize submissions and produce exports.

If the connection drops, the browser keeps pending updates in its journal and retries them when the connection returns. A locally saved response remains visibly pending until the server confirms it. The attempt’s timing and access policies determine whether a replayed update can be accepted. Deliver records late evidence separately from accepted work.

```mermaid
flowchart LR
    Browser["Learner browser<br/>local journal"] --> Worker["Edge Worker<br/>request checks and routing"]
    Worker --> Attempt["Attempt coordinator<br/>answers, timing, receipts, outbox"]
    Attempt -. "save receipt" .-> Browser
    Worker --> Content["R2<br/>assessment content and assets"]
    Attempt -->|pending writes| Data["D1<br/>reporting and pending jobs"]
    Data -->|submission and export jobs| Queue["Queues<br/>background processing"]
    Queue --> Results["Results and exports"]
```

## Content and LMS connections

Each attempt uses a fixed published assessment version. Later authoring changes leave that version intact. Deliver stores QTI content and assets separately from learner responses.

The learner and instructor interfaces support accommodations, timing policies, manual scoring, and reporting. LMS connections use Learning Tools Interoperability (LTI) 1.3 for Deep Linking, grade return, and roster access. OneRoster supports roster provisioning. Deliver records integration processing and audit events separately from learner responses.

### Review an integrity concern

Apply migration `0063_integrity.sql` and set institutional retention under **Roster → Integrity review**. Reviewers can compare submissions, inspect the evidence behind a decision and assign an independent appeal. Supervisors can refer incidents without gaining access to comparisons. See [review permissions, evidence rules and disclosure](docs/integrity.md).

### Supervise a live exam

Apply D1 migration `0055_supervision.sql` with the other migrations. Open **Roster → Supervise exam**. The monitor refreshes every ten seconds. It marks the view stale after a failed refresh, loss of connectivity or 25 seconds without fresh data. Refresh before taking action. The student player checks in every five seconds. After 45 seconds without contact the last reported work may be outdated. Contact loss alone says nothing about conduct.

Each student occupies one attendance column. Attention can overlap any column. A submitted attempt needs a server receipt. Mark late arrivals and absences explicitly. Select a student for a redacted timeline or **Transfer workstation** using the code on the replacement device. A student can request help directly from the exam. Acknowledging assigns the incident to you. Resolve it with a short operational note.

Choose a student, sitting or authorized cohort under **Take action**. Review eligible students, exclusions and deadlines. Authorize the preview within five minutes. Pause suspends the deadline and blocks commits. Resume restores elapsed pause time rounded up to the next second. A disconnected device sees changes after reconnecting. Check individual outcomes in **Interventions**.

At close, review pending submissions and open incidents. **Administration record** opens a printable snapshot of all authorized sittings, independent of search filters. It omits scores, answers, notes, message text, reasons and resolution narratives. Printing leaves the exam open. Use the existing assignment close action to close entry.

### Check a device before an exam

Apply D1 migration `0054_device_readiness.sql` before serving the updated player. Signed-in learners select **Check this device** on an upcoming or open assessment. Use the intended exam browser, check any required media and inputs, then select a shape, review it and submit. The player saves practice separately. Only a saved choice followed by a confirmed submission verifies readiness. An incomplete check leaves the normal launch rules in place.

A random browser marker is scoped to one assignment. Repeat practice after clearing site data, switching browsers or devices, or changing the required setup. A room rename preserves the result. Generated Safe Exam Browser practice configurations are for practice only.

In **Roster → Device readiness**, filter by sitting, status, issue or help request and export the displayed rows. Match a student's support reference to their row. Managers can record an alternative with a reason. The reason stays out of the student view, invigilator view and CSV. An alternative does not count as ready or change exam security.

### Schedule exam sittings

Apply migration `0053_exam_sittings.sql` with the other D1 migrations. In **Assessments**, save a draft assignment with its published version, roster, time limit and security policy. Open **Schedule sittings** to place students individually, by section or by pasting learner IDs. Select a named time zone and specify local entry times. A fixed close limits the latest start so everyone can use their full allowance. Leave the close blank for a full duration from any permitted start.

Select **Check schedule**, then a student name to preview their instructions. Fix blocking findings before publishing. Missing supervisors are warnings. Grant invigilators access to the assignment before selecting them for individual rooms. Unassigned invigilators have no access to a published sitting. Use authenticated student accounts for scheduled exams.

Publishing activates the assignment and pins its form, roster targets and common policy. A saved revision leaves the live schedule in effect. After publication, review the changed student list to send updated instructions. Existing attempts retain their snapshots. Direct activation remains available for assignments without a schedule.

For an absence makeup, create a draft assignment using another published form and target only the absent students. In **Absence makeup**, choose the original exam and confirm the absence-only policy. The original entry window must have ended or the original assignment must be closed. Existing attempts are ineligible for replacement. For linked LMS exams, students use the original LMS link and grade column. The original schedule shows attendance and makeup outcome status together.

### Correct an exam after submission

Select an assignment and open **Analytics → Item analysis → Adjust scoring**. Staff with scoring permission can choose a question, enter a reason and preview the change. The preview counts scored attempts, including retakes. Expand **Individual changes** to review decreases before confirming.

- **Accept an additional answer** keeps the original key and credits one other choice.
- **Replace the key** credits only the selected choice. Learners who selected the original key lose credit.
- **Give everyone full credit** includes omitted responses.
- **Exclude from score** removes the earned point, if any, and one possible point. The exam must retain a positive denominator.

Each decision replaces the active rule for that question. **Reverse correction** restores the preceding rule. Corrections apply to this assignment, including subsequent submissions. The published content and original responses remain intact. Check the assignment grade return counts separately for LMS delivery failures.

Supported questions use one-point single-choice QTI match-correct scoring with a recorded response identifier on an additive exam. Deliver blocks corrections when it cannot verify the key, response evidence or scoring basis, including adaptive tests and custom pass rules.

### Review an exam

Open **Review exam** in assignment analytics to review scored attempts, including retakes. The default criteria flag items with 40% or fewer correct answers or a negative corrected point-biserial. Change the thresholds for the assignment or clear either field to disable that check. Staff can also flag any question manually.

The corrected point-biserial compares binary one-point credit with the remaining points on the same exam form. The item CSV includes original and current values, sample sizes and reasons a statistic is unavailable. Automatic flags use the original scores.

Record a rationale and a next-use decision for each open item. Use **Adjust scoring** for grade changes. Applying or reversing a correction requires a fresh review decision. Finish when no open items remain. Faculty notes stay in the staff review history.

### Publish an assessment performance report

In **Review exam**, open **Performance report** to see the distribution copy. Staff with scoring permission can approve an edition after finishing the review. Check the assignment title and enter only public summaries. The report uses item numbers and omits question content, answer choices, learner identities, challenges and internal rationales. Approval saves an edition for download without sending it or changing grades.

The report uses each learner’s latest scored submission for the assigned version, including the same attempt in both columns. Means use individual percentages. Net changes compare the first revision’s previous score with the current result, accounting for exclusions that change the denominator. Missing score pairs are disclosed and omitted from both means and change counts. Item statistics use the same submission selection and their own scored denominators. Review flags still use all reviewed attempts.

A reopened review marks the old edition as superseded. Select an earlier edition to retrieve its original PDF. Draft summaries are local to the open dialog. The embedded fonts cover Latin text. Unsupported characters produce an error before approval.

### Compare competency evidence

From **Analytics**, open **Competency evidence**. Choose assignments in one institution, all participants or a targeted section, a UTC submission window, and the first or latest completed or rescored submission within that window. Select a published competency. The section filter uses current active memberships. Staff need results access for every selected assignment, including any follow-up. Program actions stay with this selection and never modify grades.

A standard matches by provider or framework, ID, version and URI within the institution. Missing versions match only other missing versions. Label-only metadata cannot establish a match. Inventory numbers follow item ID order within the assessment version. Only delivered scores contribute. A scored zero counts and a zero-point exclusion does not. A learner contributes once to the learner count per exam and once per scored item to the observation count.

The observed percentage divides earned by possible points. Assignment mastery in `reporting.ts` averages individual item percentages. For example, 1/1 and 0/3 give 25% of points and 50% mean item credit. Competencies can overlap, so never sum across them. A difference between assessments describes the selected observations and cannot demonstrate individual growth.

The default minimum group size is five. Set the institution's positive integer threshold in D1 with a bound tenant ID and minimum, for example

```sql
INSERT INTO competency_reporting_policy (tenant_id, minimum_learners)
VALUES (?, ?) ON CONFLICT(tenant_id) DO UPDATE SET minimum_learners=excluded.minimum_learners;
```

A small contributing group on any item suppresses the whole assessment row and its drill-down. The ZIP contains a printable HTML summary, assessment and item CSVs, definitions and the aggregate JSON snapshot. It excludes learner records, question text and private program actions. Reopen the same filters to retrieve stored editions. Current access is checked again and editions created under a lower minimum are withheld.

## Architecture

| Component            | Responsibility                                                                                                               |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Workers              | Handle HTTP requests, authenticate users, launch attempts, and serve content.                                                |
| Durable Objects      | Coordinate individual attempts, save responses and receipts, enforce timing and policy, and retry pending background writes. |
| D1                   | Store tenant and assignment records, roster and LMS data, reporting data, and result-processing status.                      |
| R2                   | Store published assessment packages, extracted content, media, and exports.                                                  |
| Queues and Workflows | Finalize submissions, produce exports, and run result-repair operations.                                                     |

The application is written in TypeScript. Source code is organized into three directories:

- `apps/harbor-web/`: learner and instructor interface
- `workers/runtime/`: Worker APIs and attempt processing
- `packages/`: shared protocols, content models, and database schema

To follow a response through the code, start with the [browser journal](apps/harbor-web/src/lib/attempt-journal.ts), [attempt coordinator](workers/runtime/src/attempts/attempt-durable-object.ts), [transactional outbox](workers/runtime/src/attempts/attempt-commit-outbox.ts), and [submission finalization](workers/runtime/src/queues/submit-finalization.ts).

### Result recovery

The finalization consumer writes the result, its item scores, and the completed status in one D1 batch. Both result queues request redelivery after 5 and 15 seconds for [selected dependency failures](workers/runtime/src/results/result-failure.ts). These delays apply per message. The scheduled recovery pass can also enqueue pending submissions.

Invalid QTI and exhausted retries go to the results operations view for review. If D1 cannot record the failure, the consumer requests redelivery and the queue's retry limit and dead-letter policy apply. Ordinary queue deliveries skip completed and failed jobs. Use the remediation workflow to rerun a failed job.

### Monitoring score processing

Open **Score processing** to see failures and overdue work in the current tenant. The visible page refreshes every minute. A score is overdue 60 seconds after submission. An export is overdue after 60 seconds without an update. Only the latest export for a submission contributes to an active alert.

The existing scheduled Worker logs a `result-processing-health` event each minute. Filter for `alert: true` to find failures and overdue work. This aggregate covers all tenants and contains no learner identifiers. An `invalid-result-message` alert identifies queue deliveries rejected before processing. Check the relevant dead-letter queue if delivery attempts run out. No external notification service is required.

## Run locally

Install Node 26.15.1 and pnpm 12.29.0. Then run:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

The development command starts the local Worker and web application, prepares sample data, and prints the learner and staff URLs. Stop it with Ctrl+C.

The local configuration uses synthetic test credentials and emulated storage. Use it only for isolated development, without real learner data.

The Worker uses `workers/runtime/cloudflare.config.ts` and the Cloudflare Vite plugin. `runtime-config.ts` holds its binding and trigger definitions. Local state stays under `workers/runtime/.wrangler/state`; staff browser tests use `.wrangler/staff-e2e` with authentication bypasses disabled. The directory names retain the previous local storage paths.

The current Cloudflare CLI requires a valid UUID for D1. The local fixture database now uses `00000000-0000-4000-8000-000000000001`, which creates a new database namespace. Existing database files remain intact, but the development commands do not migrate their data. Run `pnpm dev` to prepare fresh sample data.

Optional: Run `pnpm dev:preview`, `pnpm dev:services`, or `pnpm dev:access-code` for a specific development mode.

The default demo uses generated sample data. To use your own QTI ZIP, set `QFLOW_DEMO_PACKAGE` to the file path and run `pnpm dev -- --demo-source zip`. The command reports an error if the path is missing or invalid.

## Check changes

Run the following checks:

```sh
pnpm typecheck
pnpm test
pnpm build:web
pnpm build:worker
pnpm test:e2e:delivery
pnpm test:e2e:staff
```

Before running browser tests, install Chromium with `pnpm exec playwright install chromium`. Run `pnpm verify` for formatting, lint, type checks, unit tests, and both builds. CI also runs both browser suites.

See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines. Report vulnerabilities privately through the repository’s **Security → Report a vulnerability** form.

## License

QFlow Deliver uses the **GNU Affero General Public License v3 (AGPL v3)**. See [LICENSE](LICENSE). Third-party components retain their own license notices.
