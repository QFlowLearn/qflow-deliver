import { getTestEnv } from "./history-fixture";
const sql = (q: string) => getTestEnv().HARBOR_DB.prepare(q).run();
export async function additionalExam(id: string, year: number) {
  await sql(`INSERT INTO assignments(id,assessment_id,assessment_version_id,title,status,policy_snapshot_json,created_by_role,created_by_id,created_at,updated_at)
 SELECT '${id}',assessment_id,assessment_version_id,'Lab ${id}',status,policy_snapshot_json,created_by_role,created_by_id,created_at,updated_at FROM assignments WHERE id='test-2026'`);
  await sql(`INSERT INTO advising_courses VALUES('test-program','${id}','${year}-07-01')`);
  await sql(
    `INSERT INTO assignment_learner_targets VALUES('${id}','${id}','test-2026-private-1','now')`,
  );
}
export async function extraScore(assignment: string, id: string, day: number, earned: number) {
  const at = "2026-07-0" + day;
  await sql(`INSERT INTO attempt_entries(id,assessment_version_id,launch_mode,actor_kind,actor_id,delivery_policy_snapshot,manifest_object_key,current_item_id,current_item_href,created_at,assignment_id)
 SELECT '${id}',assessment_version_id,launch_mode,actor_kind,actor_id,delivery_policy_snapshot,manifest_object_key,current_item_id,current_item_href,'${at}','${assignment}' FROM attempt_entries WHERE id='attempt-test-2026-private-1'`);
  await sql(`INSERT INTO result_finalizations(id,attempt_id,assessment_version_id,assignment_id,source_receipt_id,source_sequence_number,status,materialized_from,submitted_at,finalized_at,created_at,updated_at)
 SELECT id,id,assessment_version_id,assignment_id,id,1,'complete','compatibility-submission-summary','${at}','${at}','${at}','${at}' FROM attempt_entries WHERE id='${id}'`);
  await sql(`INSERT INTO attempt_results(id,attempt_id,result_finalization_id,assessment_version_id,assignment_id,source_receipt_id,status,summary_source,total_score,max_score,submitted_at,finalized_at,created_at,updated_at)
 SELECT id,id,id,assessment_version_id,assignment_id,id,'complete','compatibility-submission-summary',${earned},10,'${at}','${at}','${at}','${at}' FROM attempt_entries WHERE id='${id}'`);
  await sql(`INSERT INTO attempt_result_items(id,attempt_result_id,item_id,answered,score,max_score,created_at)
 SELECT '${id}'||item_id,'${id}',item_id,1,${earned},10,'now' FROM attempt_result_items WHERE attempt_result_id='attempt-test-2026-private-1'`);
}
