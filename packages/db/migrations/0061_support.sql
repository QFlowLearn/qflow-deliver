CREATE TABLE support_grants (
 id TEXT PRIMARY KEY, tenant TEXT NOT NULL, actor TEXT NOT NULL REFERENCES harbor_learners(id) ON DELETE CASCADE,
 scope TEXT NOT NULL REFERENCES institution_units(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK(role='support'),
 expires TEXT, revoked TEXT, issued TEXT NOT NULL, issuer TEXT NOT NULL
);
CREATE VIEW active_support AS SELECT g.* FROM support_grants g JOIN institution_units u ON u.id=g.scope
 WHERE u.kind='school' AND u.retired IS NULL AND g.revoked IS NULL AND (g.expires IS NULL OR julianday(g.expires)>julianday('now'));
CREATE TABLE support_settings (
 tenant TEXT PRIMARY KEY, coverage TEXT NOT NULL, target INTEGER NOT NULL, retention INTEGER NOT NULL
);
CREATE TABLE support_cases (
 id TEXT PRIMARY KEY, tenant TEXT NOT NULL, school TEXT, assignment TEXT, learner TEXT NOT NULL,
 room TEXT NOT NULL, symptom TEXT NOT NULL, urgency TEXT NOT NULL, team TEXT NOT NULL, owner TEXT,
 opened TEXT NOT NULL, updated TEXT NOT NULL, waiting TEXT, resolved TEXT, handoff TEXT,
 incident TEXT, attempt TEXT
);
CREATE INDEX support_queue ON support_cases(tenant,school,updated);
CREATE INDEX support_conversation ON support_cases(tenant,learner,assignment);
CREATE TABLE support_events (
 id INTEGER PRIMARY KEY, ticket TEXT NOT NULL REFERENCES support_cases(id) ON DELETE CASCADE,
 at TEXT NOT NULL, actor TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL
);
CREATE INDEX support_thread ON support_events(ticket,id);
CREATE TABLE support_incidents (
 id TEXT PRIMARY KEY, tenant TEXT NOT NULL, school TEXT, assignment TEXT, room TEXT NOT NULL,
 opened TEXT NOT NULL, resolved TEXT
);
CREATE TABLE support_exports (
 id INTEGER PRIMARY KEY, tenant TEXT NOT NULL, ticket TEXT NOT NULL, actor TEXT NOT NULL, at TEXT NOT NULL
);

-- A failed recheck must not erase the previous successful practice timestamp.
ALTER TABLE readiness_checks ADD COLUMN last_ready_at TEXT;
UPDATE readiness_checks SET last_ready_at=checked_at WHERE receipt IS NOT NULL AND issue IS NULL;
