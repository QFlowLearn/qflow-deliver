CREATE TABLE standard_decisions (
  result_id TEXT NOT NULL REFERENCES attempt_results(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  snapshot TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  edition TEXT NOT NULL,
  PRIMARY KEY(result_id,revision,edition)
);
CREATE TABLE standard_releases (
  report_id TEXT NOT NULL REFERENCES performance_reports(id) ON DELETE CASCADE,
  result_id TEXT NOT NULL REFERENCES attempt_results(id) ON DELETE CASCADE,
  snapshot TEXT NOT NULL,
  released_at TEXT NOT NULL,
  PRIMARY KEY(result_id,report_id)
);

CREATE TABLE standard_amendments (
 id INTEGER PRIMARY KEY,
 assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
 approved_at TEXT NOT NULL,
 actor TEXT NOT NULL,
 reason TEXT NOT NULL,
 policy TEXT NOT NULL,
 preview TEXT NOT NULL
);
CREATE INDEX standard_amendments_assignment ON standard_amendments(assignment_id,id);
