-- No backfill. Existing staff, sections and exam targets retain their meaning.
CREATE TABLE institution_units (
 id TEXT PRIMARY KEY, tenant TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('school','program','period','cohort','course')),
 name TEXT NOT NULL, parent TEXT REFERENCES institution_units(id), period TEXT REFERENCES institution_units(id),
 owner TEXT REFERENCES harbor_learners(id), retired TEXT
);
CREATE UNIQUE INDEX institution_unit_name ON institution_units(tenant, kind, ifnull(parent,''), ifnull(period,''),lower(name)) WHERE retired IS NULL;
CREATE TABLE institution_courses (
 course TEXT REFERENCES institution_units(id), cohort TEXT REFERENCES institution_units(id), PRIMARY KEY(course,cohort)
);
CREATE TABLE institution_sections (
 course TEXT REFERENCES institution_units(id), section TEXT REFERENCES sections(id), PRIMARY KEY(course,section)
);
CREATE TABLE institution_exams (
 assignment TEXT PRIMARY KEY REFERENCES assignments(id) ON DELETE CASCADE,
 course TEXT NOT NULL REFERENCES institution_units(id), expected TEXT NOT NULL
);
CREATE TABLE institution_grants (
 id TEXT PRIMARY KEY, tenant TEXT NOT NULL, actor TEXT NOT NULL REFERENCES harbor_learners(id),
 scope TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('manager','scheduler','coordinator','invigilator','scorer','advisor','lead','approver')),
 expires TEXT, revoked TEXT, issued TEXT NOT NULL, issuer TEXT NOT NULL
);
CREATE INDEX institution_actor ON institution_grants(tenant,actor,scope);
CREATE TABLE institution_policies (
 tenant TEXT NOT NULL, scope TEXT NOT NULL, minutes INTEGER, readiness INTEGER,
 PRIMARY KEY(tenant,scope)
);
CREATE TABLE institution_history (
 id INTEGER PRIMARY KEY, tenant TEXT NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL,
 operation TEXT NOT NULL, scope TEXT NOT NULL, summary TEXT NOT NULL, changes TEXT NOT NULL
);
CREATE INDEX institution_history_tenant ON institution_history(tenant,id);
CREATE VIEW current_institution_grants AS
 SELECT g.* FROM institution_grants g
 WHERE revoked IS NULL AND (expires IS NULL OR julianday(expires)>julianday('now'))
 AND NOT EXISTS(SELECT 1 FROM institution_units u WHERE u.id=g.scope AND u.retired IS NOT NULL);

-- A cohort is an existing or locally managed section. Multiple memberships are intentional.
CREATE VIEW institution_scope AS
 SELECT c.id cohort,p.id program,s.id school,c.tenant FROM institution_units c
 JOIN institution_units p ON p.id=c.parent JOIN institution_units s ON s.id=p.parent
 JOIN institution_units t ON t.id=c.period
 WHERE c.kind='cohort' AND c.retired IS NULL AND p.retired IS NULL AND s.retired IS NULL AND t.retired IS NULL;
CREATE VIEW institution_program_roles AS
 SELECT g.*,s.cohort FROM current_institution_grants g JOIN institution_scope s
 ON g.tenant=s.tenant AND g.scope IN (s.school,s.program,s.cohort);

-- Include historical seats and attempts even after a target is removed.
CREATE VIEW institution_exam_people AS
 SELECT assignment_id assignment,learner_id learner FROM assignment_learner_targets
 UNION ALL SELECT t.assignment_id,m.learner_id FROM assignment_section_targets t
 JOIN section_memberships m ON m.section_id=t.section_id WHERE m.status='active'
 UNION ALL SELECT s.assignment_id,j.key FROM exam_schedules s,json_each(s.published,'$.seats') j
 UNION ALL SELECT assignment_id,actor_id FROM attempt_entries WHERE actor_kind='student-learner';

-- Never infer whole-course authority from a participant in a joint offering.
CREATE VIEW institution_exam_scopes AS
 SELECT DISTINCT o.tenant,e.assignment,g.scope FROM institution_units o
 JOIN institution_units term ON term.id=o.period AND term.retired IS NULL
 JOIN institution_units org ON org.id=o.parent AND org.retired IS NULL
 JOIN institution_exams e ON e.course=o.id
 JOIN (
  SELECT assignment scope,course FROM institution_exams
  UNION ALL SELECT id,id FROM institution_units WHERE kind='course'
  UNION ALL SELECT cohort,course FROM institution_courses
  UNION ALL SELECT s.program,k.course FROM institution_courses k JOIN institution_scope s ON k.cohort=s.cohort
  UNION ALL SELECT s.school,k.course FROM institution_courses k JOIN institution_scope s ON k.cohort=s.cohort
 ) g ON g.course=o.id
 WHERE o.kind='course' AND o.retired IS NULL AND
 (g.scope=e.assignment OR g.scope=o.id OR
 (NOT EXISTS (
 SELECT 1 FROM institution_exam_people a WHERE a.assignment=e.assignment
 AND NOT EXISTS (SELECT 1 FROM institution_courses k JOIN section_memberships m ON m.section_id=k.cohort
 WHERE k.course=o.id AND m.learner_id=a.learner AND m.status='active' AND m.role IN ('student','learner')))
 AND NOT EXISTS (SELECT 1 FROM institution_courses m LEFT JOIN institution_scope s ON s.cohort=m.cohort
 WHERE m.course=o.id AND (s.cohort IS NULL OR g.scope NOT IN(s.cohort,s.program,s.school)))));
CREATE VIEW institution_exam_roles AS
 SELECT g.*,e.assignment FROM current_institution_grants g JOIN institution_exam_scopes e
 ON e.tenant=g.tenant AND e.scope=g.scope WHERE g.role IN ('scheduler','scorer','coordinator','invigilator');
CREATE VIEW effective_advising_staff AS
 SELECT program,actor,CASE WHEN max(role='lead') THEN 'lead' ELSE 'advisor' END role FROM (
 SELECT * FROM advising_staff UNION ALL
 SELECT cohort,actor,role FROM institution_program_roles WHERE role IN ('advisor','lead')
 ) GROUP BY program,actor;
CREATE VIEW effective_advising_courses AS
 SELECT program,assignment,expected FROM advising_courses UNION ALL
 SELECT m.cohort,e.assignment,e.expected FROM institution_exams e JOIN institution_courses m ON m.course=e.course
 WHERE NOT EXISTS (SELECT 1 FROM advising_courses a WHERE a.program=m.cohort AND a.assignment=e.assignment);

CREATE VIEW effective_grading_staff AS
 SELECT tenant_id,learner_id,assignment_id,role,revoked_at,expires_at FROM staff_grants
 UNION ALL SELECT tenant,actor,assignment,role,revoked,expires FROM institution_exam_roles WHERE role='scorer';
