# Exam accessibility qualification

**Current scope** — automated Chromium regression evidence only. No independent Windows, macOS, assistive technology, secure browser, remote proctor or prepared offline combination is qualified by these checks. A practice receipt confirms the server received work. It does not establish accessibility or certify an accommodation.

Apply migration `0065_accessibility.sql` before rollout.

## Record a configuration

An institution administrator opens **Institution → Accessibility → New configuration**. Create one record per task, interaction and configuration. Use exact OS and browser releases, assistive technology, policy and build. Include the approved alternative and device profile when they affect the task. Record dependencies such as `player=0.15.0, campus-seb=3.8, practice-package=17`. Give independently updated browser channels and packages distinct names.

- **Untested** reserves a row and an owner. Record automation separately from human evidence.
- **Tested** records a successful human task. Use the independent evaluation checkbox only for an independent run.
- **Blocked** records a reproducible barrier, its owner, and the fix to verify.
- **Alternative available** records a barrier and the approved route around it. Review the alternate configuration separately. It does not turn the original route into a pass.

Store recordings and signed assessments in the institution's restricted evidence system. Enter a private reference only. Task descriptions, versions, limitations and remediation are distributable fields. Omit names, diagnoses, answers, screenshots and access tokens. **Export scope** creates a JSON inventory without private references, owners or account IDs. Include all exclusions and pending retests in the evidence supplied for #13. Review the file before distribution. This inventory is not a conformance report.

Select a task to see earlier results and record a retest. In **Dependency versions**, enter the changed name and version when upgrading or rolling back. This is a manual release step. Every referencing row needs a new run. Unrelated rows stay current. Keep the original history and test the new build with the same tasks.

## Private practice referral

1. On the student's assignment open **Check this device**. If the security mode prevents an approved tool from operating, choose **Report a blocked access tool privately**. Confirm the reference. No clinical information is requested.
2. The assignment manager opens **Device readiness** and filters for help requested. A room supervisor sees a generic compatibility problem. The general support desk receives no private referral narrative.
3. Arrange an authorized accessible workstation or alternate sitting under the existing scheduling and security rules. Record the arrangement in Device readiness, confirm it directly with the student, and verify the approved settings. The record itself does not move a seat, waive verification or alter time.
4. Repeat practice on that setup. Save an answer, submit and wait for the server receipt. Verify **Ready** and the retest time on the manager's view. An empty submission, local-only finish or failed check does not qualify. If the tool still fails, report it again and keep the barrier open.

## Outstanding human runs

Start every row below as **Untested**. Record the versions actually installed on the test date. Use synthetic accounts and a non-production sitting. Have an independent evaluator repeat the complete student and staff paths without coaching. Record stops, screen-reader speech, focus, expected and observed results, owner, remedy and retest reference for each barrier.

| Configuration to exercise                                             | Student tasks                                                                                                   | Staff tasks                                                  |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Windows, Edge, keyboard only, then Narrator                           | Sign-in through feedback, forced colors, 200% and 400% browser zoom                                             | Supervision, incident, scoring and release                   |
| Windows, Chrome, NVDA, then magnification and speech input separately | Staged material, equations, alternate table, media controls and dictation                                       | Tables, numeric summaries, report download and reading order |
| macOS, Safari, full keyboard access, then VoiceOver                   | Same journey with reduced motion and system zoom                                                                | Same staff journey with keyboard and VoiceOver               |
| Approved secure browser and separately configured proctor             | Repeat on each approved platform. Rehearse blocked tool, referral, alternate sitting and retest                 | Verify minimal disclosure, approvals and unchanged security  |
| Prepared package on each proposed offline setup                       | Verify included alternatives, restart offline in the same profile, finish locally, reconnect and obtain receipt | Confirm reconciliation, one receipt and equivalent scores    |

### Timed student script

1. Find the assignment, check in and read long instructions. Verify the individual override, approved tools, breaks, section timers, focus visibility and return from dialogs. Test a 320 CSS pixel viewport in addition to actual browser zoom. Check sign-in failures and validation with speech output.
2. Start a 90-minute exam at 09:00 with 1.5× time and no other limits. Expect 135 minutes and an 11:15 deadline. In separate runs add a shorter section limit and a permitted pause. Check the controlling clock in each view.
3. Compare pointer and keyboard answers on shuffled choices. Select, inspect, change and clear matching pairs, order, text, extended text and spatial selections. Verify equations, captions, transcript, exhibits and shared stimuli against the approved alternative. Inspect the accessibility tree and delivered payload for answer keys and future content.
4. On question 5 type `Down 3.25%`. Disconnect at 09:40 for six minutes. Expect one connection-loss announcement, a local save indication and no focus movement or per-character announcements. Reconnect at 09:46 with 89 minutes remaining. Verify server confirmation, exact text and stage after reload. A staged question does not imply offline restart support.
5. Request help. At 10:05 extend by five minutes from supervision. Expect 11:20 in both views. Confirm the screen reader announces the revision without narrating the changing countdown.
6. Cancel the stage confirmation and verify the answer remains editable. Commit, verify the next question receives focus and only now exposes revised figures. Check backward navigation against policy. Exercise question list, flags where available, validation, review, finish, return and receipt. Verify pending grading is distinct from zero and follow-up remains available with question review off.

### Staff and document script

Supervise from the keyboard. Acknowledge help, handle errors, extend time, save a grading draft, release it, correct and reverse a score, then approve a report. Compare the actual stored response identifiers, omissions, totals and released outcomes with the pointer run.

Open the actual performance report, annual packet, accreditation ZIP and student checklist. Check language, title, headings, table header associations, links, focus, page breaks, chart equivalents and reading order in the institution's browser and PDF reader. Follow each permitted reference. Compare HTML and PDF text and counts. Check restricted data is absent. Use the HTML copy when PDF fonts cannot represent the text. The checklist's print-to-PDF output is browser-generated and has no independent tagging claim.

## Reproducible checks

Run `pnpm test` and use the local worker and browser fixture setup for Playwright. The regression suites below exercise parts of the script, not a continuous human run.

- `accessibility.spec.ts` in the worker tests checks the exact 09:00–11:20 policy arithmetic. The browser suite checks real staged text recovery, mixed interactions and the qualification register.
- `question-groups`, `assessment-instructions`, `pnp-a11y-support-ui`, `readiness`, `recovery`, `continuation` and `supervision` cover protected stages, reflow, supported alternatives, receipt and timing paths. CSS widths are reflow proxies, not a substitute for native zoom.
- `score-corrections`, `annual` and `accreditation` inspect generated files. The manual scoring browser suite exercises a fixture-backed UI. Require a live human grading run before making a support claim.

## Reviewed quarterly chart

The synthetic Author fixture in `tests/fixtures/qti/reviewed-chart.zip.b64` is the original six-question package from the Author #11 transaction test. The recorded edition is `73356253e0d892bc87d25cd65ded8fb903316cfa7ca935ef2ac476f5fa8b777e`. The ZIP SHA-256 is `1cc076cbbdecc0b5cf542dda011f65bb14733c3ddc15faf48365e34137a97f84`. Fresh runs generate new IDs and approvals.

Local Chromium 159.0.8154.6, Playwright 1.65.2, 320 CSS pixels, forced colors, keyboard, no screen reader. The Deliver question-groups browser suite imported the ZIP through the local package endpoint. Questions 4 and 5 showed USD 42 and 68. Revised figures were absent from the visible page, accessibility snapshot and captured JSON. Question 6 revealed 91 and 82 after both commitments. Previous returned to question 3, skipping locked answers. The test waits for the submit control to become enabled before committing. Signed handoff tests separately reject a changed package, extra review fields and reuse of a publication ID for another edition.

Independent evaluation remains open. Repeat with NVDA on Windows and VoiceOver on macOS at 200% and 400% browser zoom. Record OS, browser, AT versions, package digest, focus order, spoken column headers and values, commitment announcement, recovery after reload, observed barriers, fixes and retest results. No conformance claim.
