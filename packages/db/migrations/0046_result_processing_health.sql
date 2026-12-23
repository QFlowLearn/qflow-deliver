CREATE INDEX result_finalizations_health_idx ON result_finalizations (status, submitted_at);
CREATE INDEX result_exports_health_idx ON result_exports (status, updated_at);
CREATE INDEX result_exports_latest_idx ON result_exports (result_finalization_id, created_at DESC);
