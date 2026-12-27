# Campus integrations

Start in **Institution → Integrations** as a tenant administrator. A course owner operates the exam through the scoped roster. Program managers and student accounts cannot inspect the integration register.

## Configure one course

1. Apply migration 0067. Configure the public HTTPS origin in `HARBOR_PUBLIC_ORIGIN`. Register the platform issuer, client, deployment, authorization, token and public key endpoints for this tenant through the existing LTI registration workflow. Keep the tool private key, state secret, admin key and signed publication secrets in the secret store.
2. Use LTI 1.3 with the tool routes below. Permit course membership reads, resource link launches, deep linking, line items and score posting. Configure a new window if required by the browser or exam rules.
3. For a published Author exam, set `QFLOW_AUTHOR_ORIGIN` to the exact HTTPS origin without a path. Link the workspace to the school and configure the same service secret in Deliver (`QFLOW_HANDOFF_SECRET`) and Author (`QFLOW_DELIVERY_SIGNING_SECRET`). Check the export receipt and edition in Author. For a standalone Deliver exam use its existing assignment. A failed Author check never converts a published exam into a standalone one.
4. Activate the assignment in QFlow. Open the tool from the intended course with the instructor role. This records the verified issuer, course and subject. It does not give the user teaching access or start an attempt.
5. In **Integrations**, select the assessment and the instructor launch from the last day. Review the maximum, end of teaching access and, when requested, the Author member ID under **Settings → Members → Details**. Preview and confirm. Each assignment pins one course, edition, maximum and primary teaching contact. Use the existing institution access controls to delegate other staff roles.
6. Reopen the assessment picker from the course and select the exam once. Open the resulting link as the instructor. Check the roster service, then preview enrollment. Some platforms return an empty roster until the course contains an actual placement. Empty responses cannot clear the class.
7. Review additions, withdrawals, identity matches and retained work. Apply the preview. Use the same course link as a designated sandbox student. Confirm the intended exam, accommodation, submission receipt and final score. Preview and send the selected grade from QFlow. Confirm the value in the course gradebook. A service acknowledgement alone does not prove what a student sees.

| Tool setting                                 | Path                    |
| -------------------------------------------- | ----------------------- |
| Login                                        | `/api/lti/login`        |
| Public keys                                  | `/api/lti/jwks`         |
| Launch and redirect                          | `/api/lti/launch`       |
| Dedicated selection endpoint where supported | `/api/lti/deep-linking` |

## Authority and exceptions

- **People.** Use the verified issuer and subject. Name and email changes do not transfer an identity. Review collisions before linking an existing person. An issuer and subject already owned by another tenant cannot be claimed.
- **Enrollment.** The platform course roster owns the managed section. The institution's existing OneRoster or local sections remain independent. Reconcile their assignment targets against the managed section in the register. Withdrawals retain work and stop re-entry through the link. Check any remaining institutional grants separately.
- **Staff.** Platform instructor status identifies a candidate. The administrator authorizes a specific course and expiry. For linked publications, live Author workspace permission is also required. A student launch cannot inherit that grant. Remove staff in Author and end the course grant in Deliver. Review independent local grants on the Access tab.
- **Accommodations.** Deliver owns learner overrides. Roster imports do not overwrite adjustments. Review late additions before opening the exam.
- **Grades.** Managed assignments use explicit, reviewed returns instead of automatic passback. Choose up to 25 eligible grades per batch. The latest attempt is displayed. Incomplete work never becomes zero. Hold a disputed grade or excuse a student without an attempt. Clearing a hold does not erase a grade already accepted by the platform. Resolve conflicting columns before posting. Rejected grades can be selected separately. A correction uses the existing line item. A failed correction retains the earlier acknowledgement.
- **Rollover.** The institution rollover preview identifies historic course links that cannot carry over. Create a new assignment and link in the next term. Verify an empty column before opening enrollment. Keep the previous register for audit.
- **Diagnostics.** Share the status download with the operator. It contains check times and totals. Do not share launch requests, session identifiers, browser traces, raw course exports or student records.

## Isolated verification record

On 2026-12-27 the local Sakai Jakarta demo (28-SNAPSHOT, deployment revision `578561b266b0`, Tomcat 10.1.60) was exercised in Chromium with one selected course. The test used a synthetic Author publication receipt, an exported four-item QTI package, a linked workspace member and production-mode staff authorization on an isolated local Worker database. The local Java process used a temporary trust store for the development CA.

- The signed LTI 1.3 picker returned a placement to Lessons. The instructor entered a scoped roster. NRPS returned 186 entries and 181 active learners.
- One student completed the four items. AGS returned 100/100. After a key correction, the same student gradebook item showed 95/100. The reviewer confirmed both values in the student view.
- Removing the test membership denied the lecturer's existing session. The acknowledged grade remained available to the institution administrator. The temporary lesson entry, tool registration and gradebook item were removed.
- This exercise covered a local course and a single submitted result. It does not qualify a campus deployment, other platform versions, other federation providers, remote proctoring or peak load. Repeat the checks in each approved environment and record the version, date, granted services and observed results separately.
