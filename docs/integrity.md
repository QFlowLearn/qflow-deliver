# Integrity review

Apply migration 0063. A tenant administrator sets the number of days to retain new cases in **Roster → Integrity review → Institutional retention**. Use the institution's approved schedule. Configure retention before using the intake form.

## Authority and records

- Tenant administrators and assessment managers with direct grants review cases in their own institution. Assignment delegates, scorers and students lack this permission. Supervisors can refer an incident visible in their room through **Supervise exam → Incidents**. A referral goes to a different active reviewer and returns a confirmation only.
- Open a case from a submission, an exam review event or an incident. Add up to two submissions. The first belongs to the selected exam. A second exam must share published item material. Inspect response patterns in the context of the identified submissions. No automatic finding, student notification, discipline or score adjustment occurs.
- Record internal reasons for triage and review. If conflicted, hand off to another reviewer. Decisions require consideration of alternative explanations. The original decision and any appeal decision each retain their own dated evidence. Only another active reviewer uninvolved in the substantive review may decide an appeal.
- Approve the exact disclosure preview before downloading. It contains the case reference, decision type, time and disposition only, plus a statement of scope. It omits names, raw answers, identifiers of attempts, allegations, other students and internal material. Do not enter credentials, provider URLs, media, diagnoses or private exam text in reasons. Review provider evidence through the existing authorized supervision workflow.
- The server checks live staff grants on every request. Staff route access, case views and successful download requests are logged. Expired cases become inaccessible and are removed with their history and case access logs on the next review request in that tenant. No background deletion process is installed. Operational access logs and source records have independent lifecycles. A retention change applies to future intake only.

## How to read a comparison

The denominator is eligible answered pairs. Match the digest of the published item and its media, retain delivered positions, and compare recorded single-choice response identifiers independent of display order. Repeated revisions, unavailable evidence, flagged pilots, items with zero maximum credit, adjustments, incompatible interactions, partial credit and ungraded answers are reported separately. An omission on either side removes the pair. A matching incorrect option's frequency uses eligible answered submissions for that exact revision across the selected exams, including the pair. Retakes are separate observations. No probability, population ranking or inference of independence is calculated.

Grouped results count each shared stimulus edition once. Every eligible answered pair in that group must match for a group match. Published item overlap indicates possible exposure. It does not establish that a student saw the item. A form created later cannot establish earlier exposure. A separately repackaged or edited item with a different digest cannot be treated as an exact match.

Device event time and server receipt time are distinct. A replay is evidence of queued work arriving. Submission clusters use UTC minutes and do not establish answer speed. Compare effective deadlines, room interventions and reported outages. Missing replay flags do not prove uninterrupted connectivity.

For a rehearsal, contrast a room with 22 submissions received in a minute after an outage against a pair sharing a rare error without any recorded replay. Check the error frequency and the exhibit grouping before choosing a disposition. Both cases require human judgment. A provider change or a score correction flags a difference on refresh. Compare the current record to the saved decision, and use independent review if reconsideration is needed. A changed record cannot be downloaded under the old approval.
