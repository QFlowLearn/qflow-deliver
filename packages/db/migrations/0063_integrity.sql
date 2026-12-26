-- Case retention is independent of assessment results and support tickets.
CREATE TABLE integrity_retention(tenant TEXT PRIMARY KEY, days INTEGER NOT NULL CHECK(days BETWEEN 1 AND 3650), actor TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE integrity_cases(
 id TEXT PRIMARY KEY, assignment TEXT NOT NULL REFERENCES assignments(id),
 source TEXT NOT NULL, reference TEXT NOT NULL, opened TEXT NOT NULL, expires TEXT NOT NULL
);
CREATE INDEX integrity_scope ON integrity_cases(assignment,expires);
CREATE TABLE integrity_history(
 id INTEGER PRIMARY KEY, case_id TEXT NOT NULL REFERENCES integrity_cases(id) ON DELETE CASCADE,
 actor TEXT NOT NULL, at TEXT NOT NULL, action TEXT NOT NULL, stage TEXT NOT NULL,
 owner TEXT NOT NULL, rationale TEXT NOT NULL, first_attempt TEXT, second_attempt TEXT,
 disposition TEXT, snapshot TEXT
);
CREATE INDEX integrity_events ON integrity_history(case_id,id);
CREATE TABLE integrity_access(
 id INTEGER PRIMARY KEY,case_id TEXT NOT NULL REFERENCES integrity_cases(id) ON DELETE CASCADE,
 actor TEXT NOT NULL,at TEXT NOT NULL,operation TEXT NOT NULL
);
CREATE INDEX integrity_item_digest ON delivery_artifacts(sha256,assessment_version_id) WHERE artifact_type='item';
