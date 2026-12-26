CREATE TABLE follow_up_events (
 id INTEGER PRIMARY KEY,
 assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
 learner_id TEXT NOT NULL REFERENCES harbor_learners(id) ON DELETE CASCADE,
 activity TEXT NOT NULL,
 actor TEXT NOT NULL,
 at TEXT NOT NULL,
 snapshot TEXT NOT NULL
);
CREATE INDEX follow_up_history ON follow_up_events(assignment_id, learner_id, activity, id);
