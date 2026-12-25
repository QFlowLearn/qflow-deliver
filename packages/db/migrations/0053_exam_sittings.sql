CREATE TABLE exam_schedules (
  assignment_id TEXT PRIMARY KEY REFERENCES assignments(id) ON DELETE CASCADE,
  draft TEXT,
  published TEXT,
  original_id TEXT REFERENCES assignments(id),
  CHECK (original_id IS NULL OR original_id <> assignment_id)
);
CREATE INDEX exam_makeups ON exam_schedules(original_id);
CREATE TABLE exam_schedule_history (
  id INTEGER PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  actor TEXT NOT NULL,
  published_at TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  affected TEXT NOT NULL
);
CREATE INDEX exam_schedule_revisions ON exam_schedule_history(assignment_id,id);
