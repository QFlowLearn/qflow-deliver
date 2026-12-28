CREATE TABLE team_activity_events(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
 edition TEXT NOT NULL,
 actor TEXT NOT NULL,
 kind TEXT NOT NULL,
 payload TEXT NOT NULL,
 recorded_at TEXT NOT NULL
);
CREATE INDEX team_activity_history ON team_activity_events(assignment_id,edition,id);
