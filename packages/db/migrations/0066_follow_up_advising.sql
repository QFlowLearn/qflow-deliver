-- Acknowledgement applies to one released message, never to the grade or verification.
CREATE TABLE follow_up_acknowledgements (
 event INTEGER PRIMARY KEY REFERENCES follow_up_events(id) ON DELETE CASCADE,
 acknowledged TEXT NOT NULL
);
CREATE INDEX follow_up_inbox ON follow_up_events(learner_id,assignment_id,activity,id);

-- Keep legacy evidence and previously issued instructions intact.
CREATE TABLE advising_plan_links (
 program TEXT NOT NULL, learner TEXT NOT NULL, plan TEXT NOT NULL,
 first_event INTEGER NOT NULL REFERENCES follow_up_events(id) ON DELETE CASCADE,
 actor TEXT NOT NULL, linked TEXT NOT NULL,
 PRIMARY KEY(program,learner,plan),
 FOREIGN KEY(program,learner,plan) REFERENCES advising_plans(program,learner,id) ON DELETE CASCADE
);
