CREATE TABLE proctor_sessions (
 id TEXT PRIMARY KEY, tenant TEXT NOT NULL,
 assignment TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
 learner TEXT NOT NULL, room TEXT NOT NULL, binding TEXT NOT NULL,
 attempt TEXT UNIQUE REFERENCES attempt_entries(id) ON DELETE CASCADE,
 state TEXT NOT NULL, checked TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
 incident TEXT UNIQUE, disposition TEXT, reviewer TEXT, reviewed TEXT,
 conclusion TEXT, warnings INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX current_proctor_seat ON proctor_sessions(assignment,learner) WHERE active=1;
