-- Program-scoped grants confer no assessment or learner access.
CREATE TABLE accreditation_members (
 tenant TEXT NOT NULL, program TEXT NOT NULL, actor TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('Contributor','Reader')),
 granted_by TEXT NOT NULL, granted TEXT NOT NULL, revoked TEXT,
 PRIMARY KEY(tenant,program,actor)
);
CREATE INDEX accreditation_access ON accreditation_members(tenant,actor,revoked);
CREATE TABLE accreditation_cycles (
 id TEXT PRIMARY KEY, tenant TEXT NOT NULL, program TEXT NOT NULL, edition TEXT NOT NULL,
 previous TEXT REFERENCES accreditation_cycles(id), definition TEXT NOT NULL, reviewer TEXT NOT NULL, created TEXT NOT NULL
);
CREATE INDEX accreditation_program ON accreditation_cycles(tenant,program,created);
CREATE TABLE accreditation_events(
 id INTEGER PRIMARY KEY, cycle TEXT NOT NULL REFERENCES accreditation_cycles(id), code TEXT NOT NULL,
 actor TEXT NOT NULL, at TEXT NOT NULL, payload TEXT NOT NULL
);
CREATE INDEX accreditation_register ON accreditation_events(cycle,code,id);
CREATE TABLE accreditation_editions(
 id TEXT PRIMARY KEY, cycle TEXT NOT NULL REFERENCES accreditation_cycles(id), created TEXT NOT NULL,
 reviewer TEXT NOT NULL, dependencies TEXT NOT NULL, bundle BLOB NOT NULL
);
CREATE INDEX accreditation_archive ON accreditation_editions(cycle,created);
