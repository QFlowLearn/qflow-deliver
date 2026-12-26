# Institution administration

Apply migration `0060_institution.sql` with the normal runtime migrations before deploying the worker. Sign in as an existing tenant administrator and open **Institution**. No data is backfilled. Unplaced assignments retain their existing grants. Existing advising and staff assignments appear in Access.

## Set up a shared course

1. In **Structure**, add the schools, programs and academic period. Add a cohort under each program for the period. Assign an owner to every cohort and offering you intend to roll over. Ownership is a contact designation and confers no permissions.
2. For a provider-managed cohort choose its existing section. Its roster and source title remain managed by that provider. A renamed institutional unit keeps its link to the original section. For a local cohort, open **Enrollment**, select a source section or existing students and preview the change. Add keeps previous members. Replace withdraws absent members. A transfer removes the selected members from the previous managed cohort. The source section stays intact. Membership uses account IDs, so students can join multiple programs.
3. Add an offering in its host school. In **Map sections**, select the participating cohorts and the actual teaching sections. With 120 Engineering students, 80 Design students and a statistics section containing 30 and 20 respectively, expect 200 distinct students and 50 enrolled. Resolve any exceptions before continuing.
4. **Place exam** connects an existing assignment and its expected date to the offering for administration, advising and annual review. It keeps existing exam targets. Verify the mapping before placing the first exam. A placed offering's links are fixed. Use a new offering for a different combination of cohorts.
5. Review the proposed change and download exceptions as needed. Apply only after checking the counts. **Activity** lists recent changes.

## Review permissions

Select an account in **Access**. Check its scopes, source, expiry and active assignments. Existing grants remain independent. Program access managers see their own enrollment slice and can delegate advising within their authority and expiration. A campus administrator can appoint new staff from existing institution accounts.

Scheduling, exam operation, scoring, advising and annual approval are separate permissions. Whole-exam access inherited through a program requires all participating cohorts and learners to be covered. Use an explicit offering or exam grant for a joint coordinator. Grant a room proctor temporary eligibility for one exam, then name them in a room and publish the schedule. Eligibility alone gives no seats. Approvers open **Annual review** for their authorized cohorts.

## Policy and rollover

In **Policies**, set defaults and preview a placed exam. Timing takes the first configured limit from offering, cohort, program, period, host school and campus, then uses assignment settings if no limit exists. Resolve differing cohort limits at the offering. A required device check cannot be waived by a lower-level default. Individual overrides and approved accommodations use the delivery timing calculation. A 90-minute exam with a 1.5× allowance gives 135 minutes. Compare proposed settings with published seats before republishing.

Create the new period first. In **Rollover**, select the offerings and their cohorts. Resolve duplicate names within the same parent and period, assign missing owners, and review expiring grants. Each copied cohort starts empty. Map next term's sections, reconcile enrollments and review staff access before placing exams. The workflow copies selected structure and unit defaults. It leaves prior results, advising notes, published seats, approvals, accommodation records and approved packets in place. Existing school and program grants continue to apply to eligible new cohorts until revoked or expired.
