CREATE TABLE readiness_checks (
 assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
 learner_id TEXT NOT NULL REFERENCES harbor_learners(id) ON DELETE CASCADE,
 configuration TEXT NOT NULL,
 device TEXT NOT NULL,
 reference TEXT NOT NULL UNIQUE,
 checked_at TEXT NOT NULL,
 issue TEXT,
 practice_id TEXT UNIQUE REFERENCES attempt_entries(id) ON DELETE SET NULL,
 saved_at TEXT,
 receipt TEXT,
 help_at TEXT,
 alternative TEXT,
 arranged_by TEXT,
 arranged_at TEXT,
 PRIMARY KEY (assignment_id,learner_id)
);
CREATE TABLE readiness_fixtures (
 tenant_id TEXT NOT NULL,
 kind TEXT NOT NULL,
 version_id TEXT NOT NULL UNIQUE REFERENCES assessment_versions(id) ON DELETE CASCADE,
 PRIMARY KEY (tenant_id,kind)
);
