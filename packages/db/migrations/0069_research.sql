CREATE TABLE research_questions (
 id TEXT PRIMARY KEY, tenant TEXT NOT NULL, owner TEXT NOT NULL, title TEXT NOT NULL,
 selection TEXT NOT NULL, minimum INTEGER NOT NULL, created TEXT NOT NULL,
 zone TEXT, hour INTEGER, destination TEXT, enabled INTEGER NOT NULL DEFAULT 0, last_day TEXT
);
CREATE INDEX research_library ON research_questions(tenant,owner);
CREATE INDEX research_due ON research_questions(enabled);
CREATE TABLE research_editions (
 id TEXT PRIMARY KEY, question TEXT NOT NULL REFERENCES research_questions(id),
 cutoff TEXT NOT NULL, prior TEXT, snapshot TEXT NOT NULL, packet BLOB NOT NULL, destination TEXT NOT NULL
);
CREATE INDEX research_archive ON research_editions(question,cutoff);
CREATE TABLE research_runs (
 id INTEGER PRIMARY KEY, question TEXT NOT NULL REFERENCES research_questions(id),
 at TEXT NOT NULL, status TEXT NOT NULL, edition TEXT
);
-- Provision separately from staff roles. Identifiers never enter an edition or schedule.
CREATE TABLE research_identifiers (
 tenant TEXT NOT NULL, actor TEXT NOT NULL, program TEXT NOT NULL, expires TEXT NOT NULL,
 PRIMARY KEY(tenant,actor,program)
);
CREATE TABLE research_destinations (
 tenant TEXT NOT NULL, recipient TEXT NOT NULL, label TEXT NOT NULL,
 PRIMARY KEY(tenant,recipient)
);
