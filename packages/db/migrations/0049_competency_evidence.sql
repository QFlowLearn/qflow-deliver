CREATE TABLE competency_reporting_policy (
 tenant_id TEXT PRIMARY KEY,
 minimum_learners INTEGER NOT NULL CHECK(typeof(minimum_learners)='integer' AND minimum_learners>=1)
);
CREATE TABLE competency_actions (
 id INTEGER PRIMARY KEY,
 tenant_id TEXT NOT NULL,
 scope TEXT NOT NULL,
 action TEXT NOT NULL,
 responsible_role TEXT NOT NULL,
 follow_up TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
 recorded_by TEXT NOT NULL,
 created_at TEXT NOT NULL
);
CREATE INDEX competency_action_scope ON competency_actions(tenant_id,scope);
CREATE TABLE competency_packets (
 id TEXT PRIMARY KEY,
 tenant_id TEXT NOT NULL,
 scope TEXT NOT NULL,
 minimum_learners INTEGER NOT NULL,
 created_at TEXT NOT NULL,
 packet BLOB NOT NULL
);
CREATE INDEX competency_packet_scope ON competency_packets(tenant_id,scope);
