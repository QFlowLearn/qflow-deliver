-- Append-only decisions. Keep the original attendance, support and receipt ledgers authoritative.
CREATE TABLE day_actions (
 id INTEGER PRIMARY KEY, tenant TEXT NOT NULL, day TEXT NOT NULL, exam TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
 room TEXT NOT NULL, seat TEXT, incident TEXT, actor TEXT NOT NULL, at TEXT NOT NULL,
 kind TEXT NOT NULL, owner TEXT, task TEXT, holder TEXT, reference TEXT, attempt TEXT
);
CREATE INDEX day_scope ON day_actions(tenant,day,exam,room,id);
CREATE TABLE day_links (
 incident TEXT REFERENCES exam_incidents(id) ON DELETE CASCADE, ticket TEXT REFERENCES support_cases(id) ON DELETE CASCADE,
 PRIMARY KEY(incident,ticket)
);
CREATE TABLE day_notices (
 id INTEGER PRIMARY KEY, incident TEXT NOT NULL REFERENCES exam_incidents(id) ON DELETE CASCADE,
 actor TEXT NOT NULL, sent TEXT NOT NULL, message TEXT NOT NULL, recipient TEXT NOT NULL, failed INTEGER NOT NULL, acknowledged TEXT
);
CREATE INDEX day_inbox ON day_notices(recipient,incident);
CREATE TABLE day_editions (
 id INTEGER PRIMARY KEY, tenant TEXT NOT NULL, day TEXT NOT NULL, actor TEXT NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL,
 exams TEXT NOT NULL, snapshot TEXT NOT NULL
);
CREATE INDEX day_reports ON day_editions(tenant,day,id);
CREATE TABLE day_acceptances (
 edition INTEGER PRIMARY KEY REFERENCES day_editions(id) ON DELETE CASCADE, actor TEXT NOT NULL, at TEXT NOT NULL
);
CREATE INDEX day_cases ON support_cases(tenant,assignment,resolved);
CREATE INDEX day_interventions ON exam_interventions(attempt_id,at);
