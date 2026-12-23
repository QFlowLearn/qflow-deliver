-- Freeze both representations. A future change to fonts or layout cannot alter an approval.
CREATE TABLE performance_reports (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  edition INTEGER NOT NULL,
  review_event_id INTEGER NOT NULL REFERENCES exam_review_events(id) ON DELETE CASCADE,
  approved_by TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  pdf BLOB NOT NULL,
  UNIQUE (assignment_id, edition)
);
