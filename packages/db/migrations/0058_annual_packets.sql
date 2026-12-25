-- Packet bytes stay in the committee archive. The index never depends on live roster rows.
CREATE TABLE annual_reviews (
 packet_id TEXT PRIMARY KEY REFERENCES competency_packets(id) ON DELETE CASCADE,
 program TEXT NOT NULL,
 approved_by TEXT NOT NULL,
 supersedes TEXT UNIQUE REFERENCES annual_reviews(packet_id),
 follows TEXT REFERENCES annual_reviews(packet_id),
 snapshot TEXT NOT NULL
);
CREATE INDEX annual_program ON annual_reviews(program);
