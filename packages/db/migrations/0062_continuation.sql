-- Opt in per form. The authoritative receipt and result remain in the delivery ledger.
CREATE TABLE continuation_policy(
 assignment TEXT PRIMARY KEY REFERENCES assignments(id) ON DELETE CASCADE,
 version TEXT NOT NULL, minutes INTEGER NOT NULL, recovery TEXT NOT NULL,
 revision TEXT NOT NULL, actor TEXT NOT NULL, at TEXT NOT NULL
);
CREATE TABLE continuation_devices(
 attempt TEXT PRIMARY KEY REFERENCES attempt_entries(id) ON DELETE CASCADE,
 revision TEXT NOT NULL, device TEXT NOT NULL, prepared TEXT NOT NULL, expires TEXT NOT NULL,
 inventory TEXT NOT NULL
);
CREATE TABLE continuation_review(
 id INTEGER PRIMARY KEY, assignment TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
 learner TEXT, action TEXT NOT NULL, reason TEXT NOT NULL, actor TEXT NOT NULL, at TEXT NOT NULL
);
CREATE INDEX continuation_history ON continuation_review(assignment,learner,id);
CREATE INDEX continuation_receipts ON attempt_evidence_events(attempt_id,event_type,outcome);
