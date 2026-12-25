# Constructor Proctor pilot

**Qualification pending.** No campus sandbox has been connected. Local contract tests exercise Deliver and substitute HTTP responses only at the provider boundary. They do not establish compatibility with a licensed account. Keep the integration disabled outside a supervised pilot until the checks below pass.

See Constructor’s [developer guide](https://docs.constructor.tech/documentation/pdfs/en/proctor-developer-guide.pdf) for the simple integration, session API and result webhook. The [learner guide](https://docs.constructor.tech/documentation/pdfs/en/proctor-learner-guide.pdf) covers equipment requirements.

## Decide whether a sitting qualifies

- Obtain campus approval for live proctoring, government or campus photo ID handling, recording, region, subcontractors, retention and deletion, accessible accommodations, appeals and the human review process. Approve a staffed support channel, a disruption procedure and an equivalent supervised on-site seat. Arrange any live proctor accommodations privately. Deliver does not send disability or accommodation notes.
- Use a timed, single-attempt institutional assignment in current desktop Chrome or Edge with HTTPS, webcam, microphone, display capture, provider framing and cookies permitted. The pilot excludes mobile, Safe Exam Browser, other lockdown combinations, direct LMS launches, LMS-linked makeups and untimed exams.
- Obtain a sandbox origin, integration name and separate signing secret for each institution from Constructor. Confirm live staffing, no calendar signup, photo ID verification before the provider reports a started session, recording settings, and the provider’s retention and deletion policy. The retention notice in Deliver describes that policy. It cannot configure deletion at Constructor.
- Allow the exact provider HTTPS origin to frame Deliver in deployment headers and in the assignment’s **Allow iframe delivery** settings. Confirm that the provider sends its origin as referrer. Ensure the provider permits the camera, audio and screen functions required for its own checks. The provider frame needs a Secure, HttpOnly, SameSite=None cookie scoped by Deliver to this seat and the underlying active login. Managed browsers that block it need an approved exception or the alternative sitting.

## Connect a sandbox

Apply the Deliver database migrations through `0056_proctor_sessions.sql`. Register the HTTPS POST endpoint `/api/proctor/review` on the public Deliver origin as the integration’s `review_url`. Add the following JSON shape to the Worker secret `CONSTRUCTOR_PROCTOR_JSON`, keyed by the actual Deliver tenant ID. Replace every example value. Use the secret manager for the environment and keep this out of source control, browser configuration and logs.

```json
{
  "campus-tenant-id": {
    "origin": "https://sandbox.provider.example",
    "player": "https://deliver.campus.example",
    "integration": "campus-pilot",
    "secret": "<provider signing secret>",
    "account": "campus-account-id",
    "campus": "Example College",
    "reviewers": ["authorized-staff-learner-id"],
    "support": "Testing office, room 106, extension 1234",
    "notice": "The live proctor checks your photo ID and records camera, audio and screen.",
    "retention": "Insert the approved recording retention and deletion notice.",
    "alternative": "Contact the testing office to book an accessible lab seat.",
    "continuity": "Keep the exam open and contact the invigilator. Continue unless paused."
  }
}
```

Both origins must be bare HTTPS origins without a trailing slash. The signing secret must be at least 32 characters. An evidence reviewer also needs permission to supervise the specific assignment and sitting. The roster and administration record contain only operational status, an incident reference and any disposition.

An assessment manager selects **Schedule sittings**, sets the mode to **Remote**, checks **Require Constructor Proctor**, validates the plan and publishes it. The assignment’s free-text proctoring label has no enforcement effect. Publication validates configuration and policy locally. It cannot verify a credential against a live service.

## Decisions and continuity

1. The learner runs the readiness check before exam day. Testing the camera and microphone requires an explicit click, opens local tracks briefly and stops them. The check tests browser capability for screen sharing. The provider performs actual screen authorization and identity checks. Practice and a readiness exception cannot grant proctor admission.
2. **Start remote check-in** opens the provider by signed form POST. The payload uses an opaque session UUID for the candidate, exam and session, a generic exam name, account information, the sitting window, effective duration rounded up to minutes and a return URL. Deliver keeps its own exact timing. The provider collects ID and media directly.
3. In the frame, **Verify admission and enter** asks the server to query the account and session. Only `started` admits a candidate. An uncreated session or a waiting state is shown as pending review. This is a waiting category, not proof that a person is currently reviewing ID. A missed start, already-ended check-in or rejected pre-entry result declines admission. Transport errors, malformed responses and mismatched identifiers block entry. No exam clock starts while waiting. Entry windows still apply.
4. In **Supervise exam**, select the student and refresh check-in. For an outage record an incident and follow the campus procedure. During an active exam Deliver checks provider status on student contact at roughly 30-second intervals. The active player displays the configured instructions and keeps saving. Staff may pause through exam supervision. Resuming through a fresh launch requires a verified provider session. A pre-start alternative requires an authorized schedule change, a reason and republication. Started attempts retain their original seat. Time adjustments remain separate.
5. After a submission receipt the result consumer calls the provider finish endpoint. Failure does not block scoring. If the provider remains unavailable, select **Finish proctor session** in supervision after recovery and confirm the status. A warning or unresolved or rejected conclusion creates a human review. Only designated reviewers can open the archive by short-lived signed POST and record Cleared, Referred or Inconclusive. A changed conclusion or warning count reopens review. No score changes follow from a flag or disposition.
6. Deliver keeps the session mapping, status, conclusion, warning count and review audit with the assignment. Apply campus records policy to these records and backups. Deliver discards callback media links, comments, warning details and reports. Never paste evidence, identity documents or credentials into incident notes or exported records.

## Sandbox qualification record

Use an approved sandbox and synthetic participants. Run the local baseline with `pnpm verify` and `pnpm test:e2e --workers=1 tests/e2e/sittings.spec.ts tests/e2e/readiness.spec.ts tests/e2e/supervision.spec.ts`. The authenticated integration cases are in `workers/runtime/test/instructor-authorization.spec.ts`.

For the live run, record the build, date, campus approver, browser version and an unrelated test-case alias for each row. Keep only sanitized outcomes. Never attach raw callback bodies, HAR files, tokens, student identifiers or recordings.

| Live check                                | Evidence to record                                                                                  | Status     |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------- |
| Pending, declined and successful check-in | Observed states, identity verification ordering, zero attempts before admission                     | Unverified |
| Start, answer, submit and finish          | Original duration, receipt present, provider finish confirmed, grade verified                       | Unverified |
| Provider outage before and after entry    | Entry blocked, support shown, last save retained, staff disposition                                 | Unverified |
| Provider sends a test warning             | Reference present, supervisor denied archive, reviewer opened archive and resolved, unchanged grade | Unverified |
| Accessible on-site alternative            | Change reason recorded, accommodations applied, score verified                                      | Unverified |
| Retention and deletion                    | Campus reviewer confirms provider-side deletion on schedule                                         | Unverified |
