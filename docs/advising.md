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

## Link approved follow-up

Author #9 has no live handoff yet. An authorized operator can import existing released plans into `advising_plans` using the originating stable plan ID. Use an approved student-facing HTTPS link that checks student access. Keep tokens, attachments, private rubrics and staff notes out of URLs and titles. A link and title are copied into the release history.

```sql
INSERT INTO advising_plans(program,learner,id,title,url,due,verified)
VALUES ('engineering-2027','learner-jamie','plan-42','Data interpretation workshop',
        'https://campus.example.edu/plans/42','2027-04-01',NULL);
```

Update the due date for an extension. Set `verified` to the originating plan's verification timestamp upon confirmed completion. Clear it if verification is reversed. Student self-report is a separate timestamp on the released instructions. It does not satisfy the plan or close an advising case. Each existing plan can be released through advising once.

## Use the workspace

1. Sign in and open **Advising** on the home page. Choose **Program rules**, enter a rule, preview the matching students and evidence, then enable it. Refresh to reevaluate. No background processing is required.
2. **Queue** includes new matches and open cases, even after an alert clears. **All students** includes students without matches. Open a name for the timeline and select a result for its item scores. **Export open queue** includes all open rows in this program regardless of search. Treat the file as a protected student record.
3. Choose an owner and due date. Acknowledge, refer, record follow-up or close with an outcome. Each action preserves the evidence at that point. A new match after closure can surface the student again. Review changed evidence before deciding on further action.
4. Choose **Release** and optionally link a plan. Preview the student instructions and confirm. Students see the same message on their home page and can report completion. Refresh the queue and reopen the case to see the receipt.

## Reading the evidence

- Both current cohort membership and assignment targeting are required. Only finalized complete or rescored student results for the assigned version are eligible. Pending scores and manual drafts are withheld. Only an explicitly released passing decision for the current score revision can count as a missed standard.
- The latest eligible attempt per requirement counts. A released published makeup takes precedence over the original. Earlier scores remain visible as superseded. Sequenced and zero-maximum results are excluded. Missing results appear on the expected date in UTC. They never count as a zero.
- Windows include today and the preceding days up to the chosen number of UTC calendar days. A competency observation sums scored item points over positive possible points using the exact provider, ID, version and URI. The minimum counts scored items per observation. A score of zero counts. Missing or insufficient evidence breaks the streak or is skipped according to the rule. A comparable success always resets it.
- Overdue rules use calendar days since the plan due date. All matching reasons appear together. Advising does not modify grades, standards, progression or LMS returns.
