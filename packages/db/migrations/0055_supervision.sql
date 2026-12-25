CREATE TABLE exam_signals (
 attempt_id TEXT PRIMARY KEY REFERENCES attempt_entries(id) ON DELETE CASCADE,
 seen_at TEXT NOT NULL, pending INTEGER NOT NULL, submitting INTEGER NOT NULL
);
CREATE TABLE exam_attendance (
 assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
 learner_id TEXT NOT NULL, mark TEXT NOT NULL, actor TEXT NOT NULL, recorded_at TEXT NOT NULL,
 PRIMARY KEY(assignment_id, learner_id)
);
CREATE TABLE exam_incidents (
 id TEXT PRIMARY KEY, assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
 room TEXT NOT NULL, learner_id TEXT, attempt_id TEXT, category TEXT NOT NULL,
 reporter TEXT NOT NULL, opened TEXT NOT NULL, owner TEXT, acknowledged TEXT, resolved TEXT, resolution TEXT, notes TEXT NOT NULL
);
CREATE INDEX incidents_exam ON exam_incidents(assignment_id,opened);
CREATE TABLE exam_previews (
 id TEXT PRIMARY KEY, assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
 actor TEXT NOT NULL, created TEXT NOT NULL, plan TEXT NOT NULL
);
CREATE TABLE exam_interventions (
 id TEXT PRIMARY KEY, assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
 learner_id TEXT NOT NULL, attempt_id TEXT, actor TEXT NOT NULL, at TEXT NOT NULL, action TEXT NOT NULL,
 reason TEXT NOT NULL, previous TEXT, deadline TEXT, outcome TEXT NOT NULL
);
CREATE INDEX interventions_exam ON exam_interventions(assignment_id,at);
