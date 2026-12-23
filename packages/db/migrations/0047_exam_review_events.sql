-- Faculty-only, append-only decisions. Grade revisions stay in the scoring ledger.
CREATE TABLE exam_review_events (
  id INTEGER PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  assessment_version_id TEXT NOT NULL REFERENCES assessment_versions(id) ON DELETE CASCADE,
  actor_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  action_json TEXT NOT NULL,
  attempt_count INTEGER NOT NULL,
  revision_count INTEGER NOT NULL,
  amendment_id TEXT REFERENCES score_amendments(id) ON DELETE SET NULL
);
CREATE INDEX exam_review_history ON exam_review_events(assignment_id, assessment_version_id, id);
