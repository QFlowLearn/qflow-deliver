# Local qualification record · 26 December 2026 UTC

The largest run exercised eight assigned learners and a second tenant with one learner. All 18 confirmed saves, nine submission receipts, nine scores and nine effective local grades matched their expected identities and values after recovery. The second tenant's manager could not read the first roster. No claim about campus capacity follows from this sample.

Tested on one Apple silicon host, Node 26.13.1, Miniflare, working tree based on 30b2208 with the changes in this commit. The [runbook](qualification.md) describes the workload, thresholds and recovery procedure. Each row represents one fresh run. Values in milliseconds show p95 for student phases and elapsed time for each one-off recovery step. With these sample sizes p95 is the maximum.

| Primary learners | First question | Second tenant | Save | Receipt | Reconnect | Drain | Grade table write | Restore |
| ---------------: | -------------: | ------------: | ---: | ------: | --------: | ----: | ----------------: | ------: |
|                2 |             24 |            24 |    7 |       8 |         6 |    15 |                 2 |      82 |
|                4 |             47 |            46 |   12 |      15 |         5 |    24 |                 2 |      91 |
|                8 |             71 |            71 |   18 |      25 |         6 |    42 |                 3 |      84 |

At the last stage the supervisor refresh took at most 7 ms. Eight submissions waited while one device held its last change. After reconnect, nine waited and the oldest had waited 36 ms. The consumer drained all nine before any grade was released. The wrong-bucket exercise returned to the working configuration in 3 ms. No unexpected errors or timeouts occurred.

The deliberate stop used a one-byte content ceiling. The first stage copied 13,312 bytes across eight objects and halted before the next cohort. Repeating with a 1 MiB ceiling passed all three stages. Each restore checked the frozen one-page report against the source PDF and opened it, reopened the matching XML and image, and reconciled through the last accepted submission. The restore code had storage access only. There was no external dispatch.

The 1,000-learner exercise used ledger fixtures only. The local runner measures endpoint availability, short interruptions and local processing. It excludes browser paint, sustained traffic, a 60-minute outage, restoration of live attempts, actual release rollback and external LMS acceptance. The Deliver release operator owns staging approval, cost and recovery objectives, baseline measurements and independent sink verification.
