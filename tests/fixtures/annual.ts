// Synthetic cohort shared by D1 and Chromium. Use only with a freshly published test version.
export function annualFixture(
  prefix: string,
  version: string,
  assessment: string,
  years = [
    [2025, 110, 76, 100],
    [2026, 105, 71, 100],
  ],
) {
  for (const value of [prefix, version, assessment])
    if (!/^[\w-]+$/.test(value)) throw new Error("Unsafe test identifier");
  const program = prefix + "-program";
  const queries = [
    `INSERT INTO sections(id,tenant_id,source_kind,source_id,title,created_at,updated_at) VALUES('${program}','tenant_local_demo','annual-fixture','${program}','Engineering ${prefix}','now','now')`,
    `INSERT INTO assessment_item_standard_alignments(id,assessment_version_id,item_id,standard_id,standard_label,provider_id,metadata_json,created_at)
 SELECT '${prefix}-map-'||item_id,assessment_version_id,item_id,'DATA-04','Data interpretation','engineering','{"standardVersion":"2024","identitySource":"identifier"}','now'
 FROM assessment_item_metadata WHERE assessment_version_id='${version}'`,
  ];
  for (const [year, size, met, assessed] of years) {
    const id = prefix + "-" + year,
      at = year + "-06-10",
      key = id + "-private-";
    queries.push(
      `INSERT INTO sections(id,tenant_id,source_kind,source_id,title,created_at,updated_at) VALUES('${id}','tenant_local_demo','annual-fixture','${id}','Class ${id}','now','now')`,
      `INSERT INTO assignments(id,assessment_id,assessment_version_id,title,status,policy_snapshot_json,created_by_role,created_by_id,created_at,updated_at) VALUES('${id}','${assessment}','${version}','Applied statistics ${year}','closed','{"availableFrom":null,"availableUntil":null,"reportingTimezone":"UTC","maxAttempts":2,"timeLimitSeconds":1800,"gracePeriodSeconds":0,"navigationMode":"free","standaloneAllowed":true,"iframeAllowed":false,"allowedEmbedOrigins":[],"secureBrowserRequired":false,"secureBrowserProviderHint":null,"proctoringProvider":null}','instructor','faculty','now','now')`,
      `INSERT INTO advising_courses VALUES('${program}','${id}','${at}')`,
      `INSERT INTO assignment_section_targets VALUES('${id}','${id}','${id}','now')`,
      `WITH RECURSIVE numbers(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM numbers WHERE n<${size})
 INSERT INTO harbor_learners(id,tenant_id,display_name,created_at,updated_at) SELECT '${key}'||n,'tenant_local_demo','Private student '||n,'now','now' FROM numbers`,
      ...[program, id].map(
        (section) =>
          `INSERT INTO section_memberships SELECT '${section}-'||id,'${section}',id,'learner','active','now','now' FROM harbor_learners WHERE id LIKE '${key}%'`,
      ),
      `INSERT INTO attempt_entries(id,assessment_version_id,launch_mode,actor_kind,actor_id,delivery_policy_snapshot,manifest_object_key,current_item_id,current_item_href,created_at,assignment_id)
 SELECT 'attempt-'||id,'${version}','institutional-sso','student-learner',id,'{}','object','item','item','${at}','${id}' FROM harbor_learners WHERE id LIKE '${key}%' AND CAST(substr(id,${key.length + 1}) AS INTEGER)<=${assessed + 1}`,
      `INSERT INTO result_finalizations(id,attempt_id,assessment_version_id,assignment_id,source_receipt_id,source_sequence_number,status,materialized_from,submitted_at,finalized_at,created_at,updated_at)
 SELECT id,id,assessment_version_id,assignment_id,id,1,'complete','compatibility-submission-summary','${at}','${at}','${at}','${at}' FROM attempt_entries WHERE assignment_id='${id}'`,
      `INSERT INTO attempt_results(id,attempt_id,result_finalization_id,assessment_version_id,assignment_id,source_receipt_id,status,summary_source,total_score,max_score,submitted_at,finalized_at,created_at,updated_at)
 SELECT id,id,id,assessment_version_id,assignment_id,id,CASE WHEN actor_id='${key}${assessed + 1}' THEN 'pending' ELSE 'complete' END,'compatibility-submission-summary',CASE WHEN CAST(substr(actor_id,${key.length + 1}) AS INTEGER)<=${met} THEN 8 ELSE 6 END,10,'${at}','${at}','${at}','${at}' FROM attempt_entries WHERE assignment_id='${id}'`,
      `INSERT INTO attempt_result_items(id,attempt_result_id,item_id,answered,score,max_score,created_at,response_summary_text)
 SELECT r.id||m.item_id,r.id,m.item_id,1,r.total_score,10,'now','PRIVATE ANSWER KEY' FROM attempt_results r JOIN assessment_item_metadata m ON m.assessment_version_id=r.assessment_version_id WHERE r.assignment_id='${id}'`,
    );
  }
  return queries;
}
