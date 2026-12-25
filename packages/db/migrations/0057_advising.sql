-- An institutional cohort section is the program boundary. Course access alone grants nothing.
CREATE TABLE advising_staff (
 program TEXT NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
 actor TEXT NOT NULL REFERENCES harbor_learners(id) ON DELETE CASCADE,
 role TEXT NOT NULL CHECK(role IN ('lead','advisor')),
 PRIMARY KEY(program,actor)
);
CREATE TABLE advising_courses (
 program TEXT NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
 assignment TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
 expected TEXT NOT NULL CHECK(date(expected) IS NOT NULL AND date(expected)=expected),
 PRIMARY KEY(program,assignment)
);
CREATE TABLE advising_rules (
 id TEXT PRIMARY KEY, program TEXT NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
 definition TEXT NOT NULL, actor TEXT NOT NULL, created TEXT NOT NULL, retired TEXT
);
CREATE UNIQUE INDEX advising_enabled ON advising_rules(program,definition) WHERE retired IS NULL;
-- Approved external requirements. Verification belongs to the originating plan.
CREATE TABLE advising_plans (
 program TEXT NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
 learner TEXT NOT NULL REFERENCES harbor_learners(id) ON DELETE CASCADE,
 id TEXT NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL CHECK(url LIKE 'https://%'),
 due TEXT NOT NULL CHECK(date(due) IS NOT NULL AND date(due)=due), verified TEXT,
 PRIMARY KEY(program,learner,id)
);
CREATE TABLE advising_events (
 id INTEGER PRIMARY KEY, program TEXT NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
 learner TEXT NOT NULL REFERENCES harbor_learners(id) ON DELETE CASCADE,
 actor TEXT NOT NULL, created TEXT NOT NULL, action TEXT NOT NULL,
 owner TEXT NOT NULL, due TEXT NOT NULL, note TEXT NOT NULL,
 instructions TEXT, plan TEXT, evidence TEXT NOT NULL
);
CREATE INDEX advising_history ON advising_events(program,learner,id);
CREATE TABLE advising_completions (
 event INTEGER PRIMARY KEY REFERENCES advising_events(id) ON DELETE CASCADE, completed TEXT NOT NULL
);
