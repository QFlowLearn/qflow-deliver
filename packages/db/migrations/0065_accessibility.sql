CREATE TABLE accessibility_reviews (
 id INTEGER PRIMARY KEY, tenant TEXT NOT NULL, actor TEXT NOT NULL, recorded TEXT NOT NULL,
 scenario TEXT NOT NULL, entry TEXT NOT NULL
);
CREATE INDEX accessibility_history ON accessibility_reviews(tenant,id);
ALTER TABLE readiness_checks ADD COLUMN access_requested_at TEXT;
ALTER TABLE readiness_checks ADD COLUMN access_retested_at TEXT;
