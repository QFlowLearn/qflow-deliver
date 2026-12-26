# Exam-day support

Apply migration `0061_support.sql` before deploying the worker. A tenant administrator can use **Institution → Access → Support agent** to authorize an account for a school and set an expiration. The **Support desk** lives at `/support`. Cases follow the host school of the placed offering. Only campus administrators handle general requests and unplaced exams. Support access alone cannot operate an exam, retrieve answers, adjust scores or transfer a workstation.

## Student intake

- Use **Get help** next to an exam, **Missing an exam?** from home, or **Request help** in a device check. Practice and submission views also offer help.
- During an exam, **Request help** sends a supervisor alert and opens a desk conversation. The case button shows the server reference. Use it to specify the symptom and read replies. The original supervision alert remains in the administration record.
- If a request cannot be confirmed, signal the room supervisor. When browser storage permits, the symptom stays in this tab until you reconnect and resend. Only the server can issue a receipt. A reference cannot open another student's case.
- If a student cannot sign in, a staff member can use **Assisted intake** with an existing account ID or email. Verify the person through the institution's normal process. Never collect passwords, identity documents or clinical information.

## During a shift

1. Refresh the queue and review waiting cases, timed interruptions and overdue handoffs. Filter by sitting and room to find related reports. The target applies to handoff age in minutes. Coverage is a manually maintained notice.
2. Take a case. Check placement, opening time, readiness, provider state, save and submission evidence. A heartbeat older than one minute is stale. Missing signals do not establish misconduct. Use the supervision incident ID and intervention record for authoritative actions. Escalate seat, timing and device changes to authorized staff.
3. Use a private note for routing context. Replies and room updates are visible to students. Keep them operational and omit personal details. A room update goes separately to each open linked case.
4. Select cases in the same room and sitting to link a desk incident. Mark the room recovered independently. Mark each student unblocked when they can resume. Keep outstanding device issues open and hand off to the next agent. A later student request reopens the conversation.
5. Response times start at server receipt. Only a human reply counts as first response. Blocked time excludes routine and closed intervals. Handoff time runs until acceptance or a reply. Resolution includes the time up to the most recent closure.

## Records and practice

A redacted JSON download excludes student identity, free text, receipt codes and staff identifiers. Each download records the actor and time. In **Settings**, campus administrators configure coverage, target and retention. Defaults are unconfirmed coverage, ten minutes and thirty days. **Remove expired records** applies the saved retention period to closed cases, unused resolved incidents and old download records. This is a manual action. It leaves the exam records intact.

Use **Practice** in the desk or **Exam-day practice** on student home. Choose a role and work through the simulated sitting. The completion file records elapsed time and steps that needed guidance. These drills run locally and have no live notification or grade effects.
