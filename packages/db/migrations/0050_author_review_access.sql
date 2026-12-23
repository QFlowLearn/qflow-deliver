-- A workspace link alone does not authorize a course's exam results.
CREATE TABLE author_review_access (
  assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  version_id TEXT NOT NULL,
  author_id TEXT NOT NULL,
  granted_by TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  PRIMARY KEY (assignment_id, version_id, author_id)
);
CREATE INDEX author_review_reader ON author_review_access(author_id);
