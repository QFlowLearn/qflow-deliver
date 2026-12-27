-- A verified launch is evidence of an identity, never an assignment grant.
CREATE TABLE campus_launches (
 registration TEXT NOT NULL REFERENCES lti_registrations(id) ON DELETE CASCADE,
 context TEXT NOT NULL, subject TEXT NOT NULL, name TEXT NOT NULL,
 kind TEXT NOT NULL, session TEXT NOT NULL, at TEXT NOT NULL,
 roster INTEGER NOT NULL, grades INTEGER NOT NULL,
 PRIMARY KEY(registration,context,subject,kind)
);
CREATE TABLE campus_courses (
 exam TEXT PRIMARY KEY REFERENCES assignments(id) ON DELETE CASCADE,
 version TEXT NOT NULL, registration TEXT NOT NULL REFERENCES lti_registrations(id),
 context TEXT NOT NULL, section TEXT NOT NULL REFERENCES sections(id),
 subject TEXT NOT NULL, expires TEXT NOT NULL, maximum REAL NOT NULL,
 owner TEXT NOT NULL, workspace TEXT, publication TEXT, member TEXT, receipt TEXT,
 verified TEXT NOT NULL, synced TEXT, revoked TEXT, instructor_at TEXT
);
CREATE INDEX campus_teaching ON campus_courses(registration,context,subject);
CREATE TABLE campus_dispositions (
 exam TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
 learner TEXT NOT NULL REFERENCES harbor_learners(id), decision TEXT NOT NULL,
 PRIMARY KEY(exam,learner)
);
CREATE TABLE campus_history (
 id INTEGER PRIMARY KEY, tenant TEXT NOT NULL, actor TEXT NOT NULL, exam TEXT NOT NULL,
 operation TEXT NOT NULL, summary TEXT NOT NULL, at TEXT NOT NULL, details TEXT NOT NULL
);
-- Preserve the last acknowledgement when a correction replaces the delivery record.
CREATE TABLE campus_returns (
 attempt TEXT PRIMARY KEY REFERENCES attempt_entries(id) ON DELETE CASCADE,
 destination TEXT NOT NULL, accepted TEXT NOT NULL, score REAL, maximum REAL
);
CREATE TRIGGER campus_ack AFTER UPDATE ON lti_outcome_deliveries
WHEN NEW.status='complete' AND NEW.delivered_at IS NOT NULL BEGIN
 INSERT INTO campus_returns SELECT NEW.attempt_id,ags_lineitem_url,NEW.delivered_at,NEW.score_given,NEW.score_maximum
 FROM lti_attempt_launches WHERE attempt_id=NEW.attempt_id AND ags_lineitem_url IS NOT NULL
 ON CONFLICT(attempt) DO UPDATE SET accepted=excluded.accepted,score=excluded.score,maximum=excluded.maximum;
END;
INSERT INTO campus_returns SELECT d.attempt_id,l.ags_lineitem_url,d.delivered_at,d.score_given,d.score_maximum
 FROM lti_outcome_deliveries d JOIN lti_attempt_launches l USING(attempt_id)
 WHERE d.status='complete' AND d.delivered_at IS NOT NULL AND l.ags_lineitem_url IS NOT NULL;
CREATE TABLE campus_staff_sessions (
 session TEXT PRIMARY KEY REFERENCES harbor_sessions(id) ON DELETE CASCADE,
 registration TEXT NOT NULL REFERENCES lti_registrations(id) ON DELETE CASCADE,
 context TEXT NOT NULL, subject TEXT NOT NULL
);
