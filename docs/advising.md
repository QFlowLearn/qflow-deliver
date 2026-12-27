# Program advising

Use [Institution administration](institution.md) to create or link cohorts, place exams and grant advising access. Advising is opt-in. Use an institutional section as the program cohort, with active learner memberships. The cohort can span several course sections. Course instructor, assessment manager and general administrator access do not confer advising access.

## Legacy provisioning for installations on migration 0057

An institution operator provisions the following rows in Deliver's D1 database. Replace the example identifiers with existing IDs from the same tenant. Verify the cohort, course assignments and staff list with the program lead before granting access. Use original assignments only. Deliver follows published makeup assignments for the students assigned to them.

```sql
INSERT INTO advising_courses(program,assignment,expected) VALUES
  ('engineering-2027','statistics-midterm','2027-03-04'),
  ('engineering-2027','materials-final','2027-05-12');
INSERT INTO advising_staff(program,actor,role) VALUES
  ('engineering-2027','department-lead','lead'),
  ('engineering-2027','faculty-advisor','advisor');
```

Both roles can read and act on all current students in the selected program. Leads also manage rules. Delete the corresponding staff row to revoke access. Changing a course target or program membership changes the results available on the next request. Keep cohort sections and learner identities for the required records period. Deleting them cascades to advising records. Follow campus guidance on notes and exports.

## Exam follow-up

Apply migration 0066. Already released activities appear on the next read. Each task follows the source assignment, learner and activity revision, identified by its first recorded event. There is no import job. Multiple requirements can explain one activity. Equal titles on different exams remain separate. A second program can view the same task without issuing another one.

- In the exam workspace, release the current decision and the activity. The assigned observer records verification. The exam team manages extensions, deferrals, waivers, withdrawals and corrections.
- On the signed-in home page, open **My follow-up** and choose an activity. The approved message remains available after the exam closes while the learner is still targeted. **Go to reassessment** points to the eligible assignment on that page. Acknowledgement records receipt of the current instructions only. Print refreshes the authorized copy.
- In **Advising**, refresh the queue. Choose **All students** to see activities before a rule matches. Open a student and expand the exam activity for deadlines, verification and review history. Overdue rules count campus calendar days starting the day after the due date. Pending checks and disputed decisions suspend overdue alerts. The latest released message remains visible. A waiver ends the obligation without recording a verification.
- **Resolved** identifies cases where the previously flagged exam activities have ended and no current alert remains. Pauses and extensions do not close outreach. **Closed** requires an advisor decision. Notes and prior outreach remain in the case. Revisit a corrected decision in the exam workspace before treating it as final.

### Existing manual plans

Program leads can expand **Review manual plans**. Each row lists only released activities for that student within the program. A stable source ID or exact resource URL suggests a match. Shared resources may be ambiguous. Names and titles never determine a match. Compare the original plan, course, activity and deadline. Leave unrelated plans alone. Select a confirmed activity and choose **Replace manual tracking**. This stores the link and who made it, retains the original row and advising history, and removes the duplicate from the active plans and student messages. Repeating the same request has no additional effect.

Unlinked external plans retain their own verification timestamp and UTC deadline. An advisor can share an external plan once. Student reports of completion are separate from verification.

## Use the workspace

1. Sign in and open **Advising** on the home page. Choose **Program rules**, enter a rule, preview the matching students and evidence, then enable it. Refresh to reevaluate. No background processing is required.
2. **Queue** includes new matches and active cases. **All students** includes students without matches. Open a name for the timeline and select a result for its item scores. **Export open queue** includes all open rows in this program regardless of search. Treat the file as a protected student record.
3. Choose an owner and due date. Acknowledge, refer, record follow-up or close with an outcome. Each action preserves the evidence at that point. A new match after closure can surface the student again. Review changed evidence before deciding on further action.
4. Choose **Release** for separate outreach and optionally link an external plan. Preview the student instructions and confirm. Students see the same message on their home page and can report completion. Refresh the queue and reopen the case to see the receipt.

## Reading the evidence

- Both current cohort membership and assignment targeting are required. Only finalized complete or rescored student results for the assigned version are eligible. Pending scores and manual drafts are withheld. Only an explicitly released passing decision for the current score revision can count as a missed standard.
- The latest eligible attempt per requirement counts. A released published makeup takes precedence over the original. Earlier scores remain visible as superseded. Sequenced and zero-maximum results are excluded. Missing results appear on the expected date in UTC. They never count as a zero.
- Windows include today and the preceding days up to the chosen number of UTC calendar days. A competency observation sums scored item points over positive possible points using the exact provider, ID, version and URI. The minimum counts scored items per observation. A score of zero counts. Missing or insufficient evidence breaks the streak or is skipped according to the rule. A comparable success always resets it.
- Overdue rules use calendar days in the exam reporting time zone for released activities and UTC for external plans. All matching reasons appear together. Advising does not modify grades, standards, progression or LMS returns.
