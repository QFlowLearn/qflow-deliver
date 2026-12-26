# Assigned exam qualification

## Run locally

Use the repository root, Node 26 and the pinned pnpm version with dependencies installed. Review the thresholds in `tools/load/qualify.mjs` before running. The command only accepts the literal local target and a fixed profile. It refuses environment URLs and extra arguments before creating a fixture. It has no remote mode.

```sh
unset BASE_URL STAGING_URL
node tools/load/qualify.mjs local smoke
node tools/load/qualify.mjs local stop   # expected exit 1 at checkpoint storage
node tools/load/qualify.mjs local steps
```

Each invocation prints a new directory under `.local/drills`. Read plan.json first. A preflight runs the ledger examples and LTI outcome tests, including a failed grade post, retry, replay, correction and reversal against the isolated platform fixture. Every stage seeds two synthetic rosters, runs, reconciles and restores in a fresh Workers test pool. Miniflare discards the databases, objects and attempts on exit. No deletion of application data is needed. Keep the run directory, especially after failure. Treat private.log as restricted. Only the aggregate JSON files are intended for review.

The steps profile uses 2, 4 and 8 assigned learners plus one ordinary learner in a different tenant. All but one start together. The last starts late and reconnects after the main submission burst. A learner receives 120 additional seconds. The readiness inspection, signed institutional sessions, launch, bootstrap, scored question and image reads, response changes, navigation to the same item, support request, supervision, submission, queue consumer and report approval use runtime code. Admission through question and media availability excludes rendering and identity-provider login. The ordinary class has separate phase names and its manager must be denied the main roster.

Each stage file gives milliseconds, nearest-rank percentiles and sample counts. Offered and successful operations per second use the interval from first start to last end within each phase. Null means below clock resolution. Nested phases overlap. A sample over five seconds counts as a timeout even if it eventually succeeded. A failed assertion or stage deadline stops escalation. An interrupted process can leave incomplete samples. Never infer a pass from missing evidence.

## Reconcile a sitting

1. In Offline delivery, refresh the collection list and select Outstanding. Check each device against its server receipt. Keep devices with local work available and follow the supervised recovery policy. Do not infer acceptance from a local finish.
2. In Score processing, check the refresh time, assignment and current published sitting. A row has a server receipt. Scoring and export delays have separate statuses. The list covers unresolved processing only. An empty list cannot account for disconnected devices. Open Support desk to investigate interruptions.
3. For the 1,000-person ledger exercise, reconcile 990 receipts against 970 results and 20 pending. Locate the ten synthetic learners 991 through 1000. After reconnection expect 30 pending, then zero after drain. Repeat for essays, keeping manual work separate from zero scores. The substitution test names both affected attempts. These are deterministic correctness tests.
4. Compare each saved sequence, item, answer and acknowledgement, submission receipt, result and grade revision. Any missing, extra, changed or foreign fact invalidates the totals. Escalate discrepancies before retrying a delivery. The assigned exercise uses a persisted local grade table. AGS transport is checked separately in preflight.

## Recovery boundaries

| Exercise              | What remains available                  | Operator action and evidence                                                                                                                                                                                                                       |
| --------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wrong content binding | Existing D1 history                     | Reject the failed item read, restore the previous binding, reopen the item and compare accepted saves.                                                                                                                                             |
| Interrupted device    | Other students, support and supervision | Withhold the final device change. Confirm the earlier answer only. Resume, save again and obtain the receipt.                                                                                                                                      |
| Paused consumer       | Receipt service                         | Inspect pending depth and oldest age at close and reconnect. Run the consumer and time the drain.                                                                                                                                                  |
| Held grades           | Completed scores                        | Check held counts before releasing to the isolated sink. Verify one effective record per expected result.                                                                                                                                          |
| Restore               | Original fixture remains untouched      | Apply migrations to separate D1, copy the quiescent allowlist and referenced objects to empty storage. Check foreign keys, object tags, ZIP item and image, frozen PDF digest and all ledger facts. The runner opens the restored PDF with PDF.js. |

Local objectives are zero missing acknowledgements through the final checkpoint and five seconds for migration, copy and verification inside the worker. PDF.js validation runs afterward. The restore path receives only storage bindings and never dispatches queues, grades or messages. The allowlist in `workers/runtime/test/qualification.ts` inventories the version, policy, roster, overrides, attempts, history, score revisions, reports, exports and local delivery evidence. The exercise has no active correction at checkpoint. Active Durable Object state, sessions and unsent device edits are outside this copy. Preserve the original devices, consult the last accepted evidence, use authorized resume where possible and arrange a documented recovery or makeup if resume is unavailable. Never fabricate receipts or resubmit grades on restore.

## Staging handoff

The release operator owns the next run. No staging run is authorized by this document.

1. Obtain written approval for the isolated account, exact origins, regions, synthetic tenants, time window, quotas, request and cost ceilings, abort contact, recovery time and loss objectives. Record build, migrations, device fleet, plan seed, course mappings, item mix, asset sizes, timings, accommodations, baseline service limits and sandbox sinks. Disable real messaging and grade routes. Verify isolation and a hard spend cap before traffic.
2. Follow the [preview baseline](README.md) at the approved rate. Repeat with `tools/load/submit-surge.js` and the same fixture. Save the full distributions, dropped iterations, timeouts and resource metrics. Preview omits assignment admission.
3. Provision synthetic courses, sections, room assignments, withdrawals and makeups in the sandbox. Use the approved campus browser harness with separate sessions. Record first interactive paint, saves over the sitting, supervisor refreshes, help, submissions, queue lag, manual scoring and sandbox grade acknowledgements. Maintain an ordinary second tenant. Record its baseline first. Export the independent roster and observed events privately using the Case and Fact fields in `ledger.ts`. Require audit to return no errors at every checkpoint.
4. Gate 250, 500, 1,000 and 2,500 active learners separately. Test synchronized 1,000 starts, 1,000 submissions in 60 seconds and 5,000 sustained only within approved limits. Stop at the first mismatch, cross-tenant effect, breached latency or failure threshold, queue limit or cost ceiling. Preserve the failed stage and repeat from the smallest stage after remediation.
5. Separately rehearse room interruption, a paused queue, a grade endpoint outage and rollback to the pinned previous release. Test 60 minutes disconnected only for qualified device modes. Capture the last confirmed and first unconfirmed changes. Checkpoints must include D1, immutable R2 versions, pending jobs, correction history and sandbox delivery IDs. Restore into a separate account with integrations disabled and egress denied. Check zero outbound events in independent sink logs. Compare the exact exam, report edition and ledger before releasing any work. Record elapsed recovery and last recoverable event against the agreed objectives.
6. Remove only the run's sandbox courses, rosters, grants, objects, queues and fixtures using the approved environment teardown. Verify both tenant inventories. Share sanitized aggregate results, limits, exclusions, unresolved incidents and next owner.

See [local evidence](local-evidence.md) for the measured configuration.
