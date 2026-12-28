import { releasedGrades, returnScore } from "../src/results/team-policy";
import { teamPackage } from "./team-package";
import type { TeamDashboard, TeamView } from "@harbor/attempt-protocol";
import amendedXml from "../../../tests/fixtures/qti/author-standard/amended.xml?raw";
import { scoreSubmissionWithAuthoritativeQti } from "../src/results/qti-server-scoring";
import type { DeliveryManifest } from "@harbor/content-model";
import standard0 from "../../../tests/fixtures/qti/author-standard/assessment.xml?raw";
import standard1 from "../../../tests/fixtures/qti/author-standard/imsmanifest.xml?raw";
import standard2 from "../../../tests/fixtures/qti/author-standard/items/item-03388ab5-b028-42d4-b1a0-c493814443b9-r1.xml?raw";
import standard3 from "../../../tests/fixtures/qti/author-standard/items/item-275fc332-c06c-4819-8f49-e0e7e34fe33d-r1.xml?raw";
import standard4 from "../../../tests/fixtures/qti/author-standard/items/item-5ce76866-cd9c-46c9-b617-4f6eba356b78-r1.xml?raw";
import standard5 from "../../../tests/fixtures/qti/author-standard/items/item-e9fa034d-bad3-455a-9a6a-5cb39e2780f1-r1.xml?raw";
import weighted from "../../../tests/fixtures/qti/author-weighted-choice.xml?raw";
import { network } from "./network";
import { http } from "msw/http";
import { qflowPublish } from "../src/routes/qflow/publish";
import { signHmacSha256Hex } from "../src/security/hmac-signed-value";
import type { QflowPublishResponse } from "@harbor/attempt-protocol";
import { applyActiveScoreAmendmentsForAttemptResult } from "../src/results/score-amendments";
import {
  competencyKey,
  observed,
  comparison,
  type EvidenceWorkspace,
} from "@harbor/attempt-protocol";
import JSZip from "jszip";
import { applyD1Migrations } from "cloudflare:test";
import { env, exports as workerExports } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AssignmentHistoryResponse,
  ExamReview,
  PerformanceWorkspace,
  CreateScoreAmendmentResponse,
  DeactivateScoreAmendmentResponse,
  InstructorAssignmentReportingResponse,
  InstructorAssignmentResultsResponse,
  ScoreAmendmentEvidenceExportResponse,
  ScoreAmendmentPreviewResponse,
  ScoreAmendmentsResponse,
  StudentLaunchActor,
} from "@harbor/attempt-protocol";
import manifestXml from "../../../tests/fixtures/qti/basic-assessment/imsmanifest.xml?raw";
import itemXml from "../../../tests/fixtures/qti/presidents-sampler-demo/items/item-1.xml?raw";
import stimulusSvg from "../../../tests/fixtures/qti/basic-assessment/assets/stimulus.svg?raw";
import { createAttemptEntry } from "../src/launch/create-preview-attempt";
import {
  ensureLearnerIdentity,
  createHarborSession,
  buildSessionCookieHeader,
} from "../src/routes/auth/session";

const SCORE_AMENDMENTS_TENANT_ID = "tenant_local_demo";

function getTestEnv(): {
  HARBOR_DB: D1Database;
  CONTENT_BUCKET: R2Bucket;
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
} {
  return env as unknown as {
    HARBOR_DB: D1Database;
    CONTENT_BUCKET: R2Bucket;
    TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
  };
}

async function resetDb(): Promise<void> {
  const { HARBOR_DB, CONTENT_BUCKET, TEST_MIGRATIONS } = getTestEnv();
  await applyD1Migrations(HARBOR_DB, TEST_MIGRATIONS);

  const knownTables = [
    "author_review_access",
    "qflow_assessment_mappings",
    "qflow_publish_requests",
    "qflow_tenant_links",
    "competency_actions",
    "competency_packets",
    "competency_reporting_policy",
    "assignment_section_targets",
    "section_memberships",
    "sections",
    "score_amendment_applications",
    "result_score_revisions",
    "score_amendments",
    "result_exports",
    "attempt_result_items",
    "attempt_results",
    "result_finalizations",
    "attempt_evidence_events",
    "attempt_entries",
    "assignment_learner_targets",
    "learner_identities",
    "harbor_learners",
    "assignments",
    "delivery_artifacts",
    "assessment_versions",
    "assessments",
  ];

  const tables = await HARBOR_DB.prepare(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${knownTables
      .map(() => "?")
      .join(", ")})`,
  )
    .bind(...knownTables)
    .all<{ name: string }>();

  const deleteStatements = knownTables
    .filter((tableName) => tables.results.some((table) => table.name === tableName))
    .map((tableName) => `DELETE FROM ${tableName}`);

  if (deleteStatements.length > 0) {
    await HARBOR_DB.exec(`${deleteStatements.join("; ")};`);
  }

  let cursor: string | undefined;
  do {
    const listed = await CONTENT_BUCKET.list({ cursor });
    await Promise.all(listed.objects.map((object) => CONTENT_BUCKET.delete(object.key)));
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
}

async function createFixturePackage(itemCount: number, editions = false): Promise<Uint8Array> {
  const zip = new JSZip();
  let manifest = manifestXml;
  for (let n = 2; n <= itemCount; n++) {
    const id = "item-" + n;
    manifest = manifest
      .replace(
        "</organization>",
        `<item identifier="${id}" identifierref="${id}-resource"/></organization>`,
      )
      .replace(
        "</resources>",
        `<resource identifier="${id}-resource" type="imsqti_item_xmlv3p0" href="items/${id}.xml"><file href="items/${id}.xml"/></resource></resources>`,
      );
    zip.file("items/" + id + ".xml", itemXml.replace('identifier="item-1"', `identifier="${id}"`));
  }
  if (editions) {
    zip.file("items/item-38.xml", weighted);
    zip.file(
      "items/item-39.xml",
      weighted
        .replace('identifier="item-38"', 'identifier="item-39"')
        .replace(">0</qti-base-value>", ">0.5</qti-base-value>"),
    );
  }
  if (editions)
    for (const n of [1, 12, 38, 40, 72]) {
      const file = '<file href="items/item-' + n + '.xml"/>';
      let mappings = (n === 1 ? ["2026", "2027"] : ["2027"])
        .map(
          (v) =>
            `<csm:curriculumStandardsMetadataSet resourceLabel="qflow:edition:${v}"><csm:curriculumStandardsMetadata providerId="medicine"><csm:setOfGUIDs><csm:labelledGUID><csm:label>Interpretation</csm:label><csm:GUID>DATA-04</csm:GUID></csm:labelledGUID></csm:setOfGUIDs></csm:curriculumStandardsMetadata></csm:curriculumStandardsMetadataSet>`,
        )
        .join("");
      if (n === 1) {
        const latest = mappings.slice(mappings.lastIndexOf("<csm:curriculumStandardsMetadataSet"));
        mappings += latest
          .replace('providerId="medicine"', 'providerId="dental"')
          .replace(">Interpretation<", ">Imaging<")
          .replace("<csm:GUID>", "<csm:caseItemURI>urn:dx</csm:caseItemURI><csm:GUID>");
        mappings += latest
          .replace("qflow:edition:2027", "legacy")
          .replace("<csm:GUID>DATA-04</csm:GUID>", "");
      }
      manifest = manifest.replace(
        file,
        '<metadata xmlns:csm="http://www.imsglobal.org/xsd/qti/qtiv3p0/imscsmd_v1p1">' +
          mappings +
          "</metadata>" +
          file,
      );
    }
  zip.file("imsmanifest.xml", manifest);
  zip.file(
    "items/item-1.xml",
    itemXml
      .replaceAll('identifier="A"', 'identifier="choice-a"')
      .replaceAll('identifier="C"', 'identifier="choice-c"')
      .replace(">A<", ">choice-a<")
      .replace("Thomas Jefferson", "George Washington")
      .replace('max-choices="1"', 'shuffle="true" max-choices="1"'),
  );
  zip.file("assets/stimulus.svg", stimulusSvg);
  return zip.generateAsync({ type: "uint8array" });
}

async function publishFixture(itemCount: number): Promise<{
  assessmentId: string;
  assessmentVersionId: string;
}> {
  const response = await workerExports.default.fetch(
    new Request("https://harbor.local/internal/publish?assessmentSlug=score-amendments", {
      method: "POST",
      headers: {
        "content-type": "application/zip",
        "x-harbor-package-name": "score-amendments.zip",
        "x-harbor-tenant-id": SCORE_AMENDMENTS_TENANT_ID,
      },
      body: (await createFixturePackage(itemCount)).buffer as ArrayBuffer,
    }),
  );

  expect(response.status).toBe(201);
  return response.json();
}

async function postJson(path: string, body: unknown): Promise<Response> {
  return workerExports.default.fetch(
    new Request(`https://harbor.local${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    }),
  );
}

async function getJson(path: string): Promise<Response> {
  return workerExports.default.fetch(new Request(`https://harbor.local${path}`));
}

async function createLearner(
  subject: string,
  displayName: string,
): Promise<{
  id: string;
  displayName: string;
}> {
  const { HARBOR_DB } = getTestEnv();
  const learner = await ensureLearnerIdentity({
    db: HARBOR_DB,
    tenantId: SCORE_AMENDMENTS_TENANT_ID,
    providerKind: "institutional-sso",
    issuer: "https://institution.harbor.local",
    subject,
    displayName,
    email: `${subject}@example.edu`,
  });

  return {
    id: learner.id,
    displayName: learner.displayName,
  };
}

async function createAssignedAttempt(input: {
  assessmentVersionId: string;
  assignmentId: string;
  learnerId: string;
  displayName: string;
}) {
  const { HARBOR_DB, CONTENT_BUCKET } = getTestEnv();
  const actor: StudentLaunchActor = {
    kind: "student-learner",
    learnerId: input.learnerId,
    sessionId: null,
    id: input.learnerId,
    displayName: input.displayName,
  };

  return createAttemptEntry({
    db: HARBOR_DB,
    bucket: CONTENT_BUCKET,
    assessmentVersionId: input.assessmentVersionId,
    assignmentId: input.assignmentId,
    launch: {
      mode: "institutional-sso",
      actor,
    },
    launchSnapshot: {
      launchMode: "institutional-sso",
      assignmentId: input.assignmentId,
      learnerId: input.learnerId,
      sessionId: null,
      actor,
      launchedAt: new Date().toISOString(),
    },
  });
}

async function seedScoredResult(input: {
  attemptId: string;
  assessmentVersionId: string;
  assignmentId: string;
  responseSummary: string;
  score: number;
  maxScore: number;
}): Promise<{
  resultId: string;
  finalizationId: string;
  sourceReceiptId: string;
}> {
  const { HARBOR_DB } = getTestEnv();
  const now = new Date().toISOString();
  const finalizationId = `rfinal_${input.attemptId.replaceAll("-", "")}`;
  const resultId = `ares_${input.attemptId.replaceAll("-", "")}`;
  const sourceReceiptId = `receipt_${input.attemptId}`;

  await HARBOR_DB.batch([
    HARBOR_DB.prepare(
      "INSERT INTO result_finalizations (id, attempt_id, assessment_version_id, assignment_id, source_receipt_id, source_sequence_number, status, materialized_from, submitted_at, finalized_at, error_message, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(
      finalizationId,
      input.attemptId,
      input.assessmentVersionId,
      input.assignmentId,
      sourceReceiptId,
      1,
      "complete",
      "authoritative-qti-snapshot",
      now,
      now,
      null,
      now,
      now,
    ),
    HARBOR_DB.prepare(
      "INSERT INTO attempt_results (id, attempt_id, result_finalization_id, assessment_version_id, assignment_id, source_receipt_id, status, summary_source, total_score, max_score, passed, test_outcome_variables_json, submitted_at, finalized_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(
      resultId,
      input.attemptId,
      finalizationId,
      input.assessmentVersionId,
      input.assignmentId,
      sourceReceiptId,
      "complete",
      "authoritative-qti-snapshot",
      input.score,
      input.maxScore,
      null,
      JSON.stringify([
        {
          identifier: "SCORE",
          value: input.score,
        },
        {
          identifier: "MAXSCORE",
          value: input.maxScore,
        },
      ]),
      now,
      now,
      now,
      now,
    ),
    HARBOR_DB.prepare(
      "INSERT INTO attempt_result_items (id, attempt_result_id, item_position, item_id, item_identifier, item_title, answered, response_summary_text, response_variables_json, score, max_score, outcome_variables_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(
      `aresitm_${input.attemptId.replaceAll("-", "")}`,
      resultId,
      0,
      "item-1",
      "item-1",
      "Example item",
      1,
      input.responseSummary,
      JSON.stringify([{ identifier: "RESPONSE", value: input.responseSummary }]),
      input.score,
      input.maxScore,
      JSON.stringify([
        {
          identifier: "SCORE",
          value: input.score,
        },
        {
          identifier: "MAXSCORE",
          value: input.maxScore,
        },
      ]),
      now,
    ),
  ]);

  return {
    resultId,
    finalizationId,
    sourceReceiptId,
  };
}

async function seedCompletedResultExport(input: {
  exportId: string;
  attemptId: string;
  attemptResultId: string;
  resultFinalizationId: string;
  assignmentId: string;
  assessmentVersionId: string;
  sourceReceiptId: string;
}): Promise<void> {
  const { HARBOR_DB } = getTestEnv();
  const now = new Date().toISOString();

  await HARBOR_DB.prepare(
    "INSERT INTO result_exports (id, attempt_id, attempt_result_id, result_finalization_id, assignment_id, assessment_version_id, source_receipt_id, export_format, status, artifact_path, artifact_content_type, artifact_sha256, artifact_size_bytes, retry_of_export_id, exported_at, error_message, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(
      input.exportId,
      input.attemptId,
      input.attemptResultId,
      input.resultFinalizationId,
      input.assignmentId,
      input.assessmentVersionId,
      input.sourceReceiptId,
      "qti3-results-report",
      "complete",
      `results/${input.exportId}.xml`,
      "application/xml; charset=utf-8",
      "stale-artifact-sha",
      128,
      null,
      now,
      null,
      now,
      now,
    )
    .run();
}

async function seedResponseEvidence(input: {
  evidenceId: string;
  attemptId: string;
  assessmentVersionId: string;
  assignmentId: string;
  responseSummary: string;
  sequenceNumber: number;
}): Promise<void> {
  const { HARBOR_DB } = getTestEnv();
  const now = new Date(Date.now() + input.sequenceNumber).toISOString();

  await HARBOR_DB.prepare(
    "INSERT INTO attempt_evidence_events (id, attempt_id, assessment_version_id, assignment_id, event_id, event_type, evidence_kind, sequence_number, idempotency_key, client_session_id, item_id, item_href, response_key, client_timestamp, server_timestamp, outcome, receipt_id, event_source, flags_json, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(
      input.evidenceId,
      input.attemptId,
      input.assessmentVersionId,
      input.assignmentId,
      `evt_${input.evidenceId}`,
      "response.changed",
      "response",
      input.sequenceNumber,
      `idem_${input.evidenceId}`,
      "score_amendment_session",
      "item-1",
      "items/item-1.xml",
      "RESPONSE",
      now,
      now,
      "accepted",
      `receipt_${input.evidenceId}`,
      "client",
      "{}",
      JSON.stringify({
        responseKey: "RESPONSE",
        responseState: {
          itemState: {
            responseVariables: [
              {
                identifier: "RESPONSE",
                value: input.responseSummary,
              },
            ],
          },
        },
      }),
      now,
    )
    .run();
}

beforeEach(async () => {
  await resetDb();
});

async function createExam(
  learners: { id: string }[],
  itemCount = 2,
  assignmentId = "assign_score_amendments_01",
  fromAuthor?: { assessmentId: string; assessmentVersionId: string },
) {
  const published = fromAuthor ?? (await publishFixture(itemCount));
  const createAssignment = await postJson("/api/instructor/assignments", {
    assignmentId,
    assessmentId: published.assessmentId,
    assessmentVersionId: published.assessmentVersionId,
    title: "Score Amendments",
    status: "active",
    actor: {
      role: "instructor",
      actorId: "instructor_score",
      displayName: "Score Instructor",
    },
    policySnapshot: {
      availableFrom: "2026-03-27T00:00:00.000Z",
      availableUntil: "2026-03-30T00:00:00.000Z",
      reportingTimezone: "America/New_York",
      maxAttempts: 3,
      timeLimitSeconds: 1800,
      gracePeriodSeconds: 30,
      navigationMode: "free",
      standaloneAllowed: true,
      iframeAllowed: false,
      allowedEmbedOrigins: [],
      secureBrowserRequired: false,
      secureBrowserProviderHint: null,
      proctoringProvider: null,
    },
    targets: learners.map((learner) => ({
      kind: "learner",
      learnerId: learner.id,
    })),
  });
  expect(createAssignment.status).toBe(201);

  return { published, assignmentId };
}

describe("score amendments and rescoring", () => {
  it("keeps submitted results, applies corrected-answer amendments, and records item-level revision evidence", async () => {
    const learners = await Promise.all([
      createLearner("choice-c-learner", "Choice C Learner"),
      createLearner("choice-a-learner", "Choice A Learner"),
    ]);
    const { published, assignmentId } = await createExam(learners);
    const choiceCAttempt = await createAssignedAttempt({
      assessmentVersionId: published.assessmentVersionId,
      assignmentId,
      learnerId: learners[0].id,
      displayName: learners[0].displayName,
    });
    const choiceAAttempt = await createAssignedAttempt({
      assessmentVersionId: published.assessmentVersionId,
      assignmentId,
      learnerId: learners[1].id,
      displayName: learners[1].displayName,
    });
    const choiceCSeedResult = await seedScoredResult({
      attemptId: choiceCAttempt.attemptId,
      assessmentVersionId: published.assessmentVersionId,
      assignmentId,
      responseSummary: "choice-c",
      score: 0,
      maxScore: 1,
    });
    await seedResponseEvidence({
      evidenceId: "aev_choice_c_latest",
      attemptId: choiceCAttempt.attemptId,
      assessmentVersionId: published.assessmentVersionId,
      assignmentId,
      responseSummary: "choice-c",
      sequenceNumber: 4,
    });
    await seedScoredResult({
      attemptId: choiceAAttempt.attemptId,
      assessmentVersionId: published.assessmentVersionId,
      assignmentId,
      responseSummary: "choice-a",
      score: 1,
      maxScore: 1,
    });
    await seedResponseEvidence({
      evidenceId: "aev_choice_a_latest",
      attemptId: choiceAAttempt.attemptId,
      assessmentVersionId: published.assessmentVersionId,
      assignmentId,
      responseSummary: "choice-a",
      sequenceNumber: 3,
    });
    await seedCompletedResultExport({
      exportId: "rexp_choice_c_stale",
      attemptId: choiceCAttempt.attemptId,
      attemptResultId: choiceCSeedResult.resultId,
      resultFinalizationId: choiceCSeedResult.finalizationId,
      assignmentId,
      assessmentVersionId: published.assessmentVersionId,
      sourceReceiptId: choiceCSeedResult.sourceReceiptId,
    });

    const previewResponse = await postJson(
      `/api/instructor/assignments/${assignmentId}/score-amendments/preview`,
      {
        actor: {
          role: "instructor",
          actorId: "instructor_score",
          displayName: "Score Instructor",
        },
        itemId: "item-1",
        action: "set-correct-response",
        responseMatchText: "choice-c",
        reason: "Correct answer should have been C, not A.",
      },
    );
    expect(previewResponse.status).toBe(200);
    const preview = await previewResponse.json<ScoreAmendmentPreviewResponse>();
    expect(preview).toMatchObject({
      assignmentId,
      itemId: "item-1",
      action: "set-correct-response",
      responseMatchText: "choice-c",
      totalScoredAttemptCount: 2,
      affectedAttemptCount: 2,
      affectedApplicationCount: 2,
      supersededAmendmentIds: [],
    });
    expect(
      new Map(
        preview.attempts.map((attempt) => [
          attempt.attemptId,
          {
            currentTotalScore: attempt.currentTotalScore,
            amendedTotalScore: attempt.amendedTotalScore,
            evidenceId: attempt.applications[0]?.responseEvidenceEventId,
            evidenceSequence: attempt.applications[0]?.responseEvidenceSequenceNumber,
          },
        ]),
      ),
    ).toEqual(
      new Map([
        [
          choiceAAttempt.attemptId,
          {
            currentTotalScore: 1,
            amendedTotalScore: 0,
            evidenceId: "aev_choice_a_latest",
            evidenceSequence: 3,
          },
        ],
        [
          choiceCAttempt.attemptId,
          {
            currentTotalScore: 0,
            amendedTotalScore: 1,
            evidenceId: "aev_choice_c_latest",
            evidenceSequence: 4,
          },
        ],
      ]),
    );
    const previewRevisionCount = await getTestEnv()
      .HARBOR_DB.prepare("SELECT COUNT(*) AS count FROM result_score_revisions")
      .first<{ count: number }>();
    expect(previewRevisionCount?.count).toBe(0);

    const correctionResponse = await postJson(
      `/api/instructor/assignments/${assignmentId}/score-amendments`,
      {
        actor: {
          role: "instructor",
          actorId: "instructor_score",
          displayName: "Score Instructor",
        },
        itemId: "item-1",
        action: "set-correct-response",
        responseMatchText: "choice-c",
        reason: "Correct answer should have been C, not A.",
      },
    );
    expect(correctionResponse.status).toBe(201);
    const correction = await correctionResponse.json<CreateScoreAmendmentResponse>();
    expect(correction.appliedAttemptCount).toBe(2);
    expect(correction.revisionCount).toBe(2);

    const { HARBOR_DB } = getTestEnv();
    const staleExport = await HARBOR_DB.prepare(
      "SELECT status, artifact_path, artifact_content_type, artifact_sha256, artifact_size_bytes, exported_at, error_message FROM result_exports WHERE id = ?",
    )
      .bind("rexp_choice_c_stale")
      .first<{
        status: string;
        artifact_path: string | null;
        artifact_content_type: string | null;
        artifact_sha256: string | null;
        artifact_size_bytes: number | null;
        exported_at: string | null;
        error_message: string | null;
      }>();
    expect(staleExport).toEqual({
      status: "pending",
      artifact_path: null,
      artifact_content_type: null,
      artifact_sha256: null,
      artifact_size_bytes: null,
      exported_at: null,
      error_message: null,
    });

    const correctedResults = await HARBOR_DB.prepare(
      "SELECT attempt_id, status, total_score, max_score, passed, test_outcome_variables_json FROM attempt_results ORDER BY attempt_id",
    ).all<{
      attempt_id: string;
      status: string;
      total_score: number;
      max_score: number;
      passed: number | null;
      test_outcome_variables_json: string;
    }>();
    expect(
      new Map(
        correctedResults.results.map((row) => [
          row.attempt_id,
          {
            status: row.status,
            totalScore: row.total_score,
            maxScore: row.max_score,
            passed: row.passed,
            outcomes: JSON.parse(row.test_outcome_variables_json),
          },
        ]),
      ),
    ).toEqual(
      new Map([
        [
          choiceAAttempt.attemptId,
          {
            status: "rescored",
            totalScore: 0,
            maxScore: 1,
            passed: null,
            outcomes: [
              {
                identifier: "SCORE",
                value: 0,
              },
              {
                identifier: "MAXSCORE",
                value: 1,
              },
            ],
          },
        ],
        [
          choiceCAttempt.attemptId,
          {
            status: "rescored",
            totalScore: 1,
            maxScore: 1,
            passed: null,
            outcomes: [
              {
                identifier: "SCORE",
                value: 1,
              },
              {
                identifier: "MAXSCORE",
                value: 1,
              },
            ],
          },
        ],
      ]),
    );

    const itemRows = await HARBOR_DB.prepare(
      "SELECT attempt_result_id, response_summary_text, score, max_score, base_score, base_max_score, score_amended, score_amendment_ids_json FROM attempt_result_items ORDER BY response_summary_text",
    ).all<{
      attempt_result_id: string;
      response_summary_text: string;
      score: number;
      max_score: number;
      base_score: number;
      base_max_score: number;
      score_amended: number;
      score_amendment_ids_json: string;
    }>();
    expect(itemRows.results.map((row) => row.response_summary_text)).toEqual([
      "choice-a",
      "choice-c",
    ]);
    expect(itemRows.results.map((row) => row.score)).toEqual([0, 1]);
    expect(itemRows.results.map((row) => row.base_score)).toEqual([1, 0]);
    expect(itemRows.results.every((row) => row.score_amended === 1)).toBe(true);
    expect(
      itemRows.results.every((row) =>
        row.score_amendment_ids_json.includes(correction.amendment.id),
      ),
    ).toBe(true);

    const revisionCount = await HARBOR_DB.prepare(
      "SELECT COUNT(*) AS count FROM result_score_revisions",
    ).first<{ count: number }>();
    const applicationCount = await HARBOR_DB.prepare(
      "SELECT COUNT(*) AS count FROM score_amendment_applications",
    ).first<{ count: number }>();
    expect(revisionCount?.count).toBe(2);
    expect(applicationCount?.count).toBe(2);

    const listResponse = await getJson(
      `/api/instructor/assignments/${assignmentId}/score-amendments`,
    );
    expect(listResponse.status).toBe(200);
    const amendmentList = await listResponse.json<ScoreAmendmentsResponse>();
    expect(amendmentList.amendments).toHaveLength(1);
    expect(amendmentList.amendments[0]).toMatchObject({
      id: correction.amendment.id,
      status: "active",
      appliedAttemptCount: 2,
    });

    const resultsResponse = await getJson(`/api/instructor/assignments/${assignmentId}/results`);
    expect(resultsResponse.status).toBe(200);
    const results = await resultsResponse.json<InstructorAssignmentResultsResponse>();
    const choiceCResult = results.rows.find(
      (row) => row.learner.displayName === "Choice C Learner",
    );
    expect(choiceCResult?.latestResultStatus).toBe("rescored");
    expect(choiceCResult?.latestScoreRevision).toMatchObject({
      attemptId: choiceCAttempt.attemptId,
      previousTotalScore: 0,
      amendedTotalScore: 1,
      reason: "Correct answer should have been C, not A.",
    });
    expect(choiceCResult?.latestScoreRevision?.applications[0]?.responseEvidenceEventId).toBe(
      "aev_choice_c_latest",
    );
    expect(
      choiceCResult?.latestScoreRevision?.applications[0]?.responseEvidenceSequenceNumber,
    ).toBe(4);

    const historyResponse = await getJson(`/api/attempts/${choiceCAttempt.attemptId}/history`);
    expect(historyResponse.status).toBe(200);
    const history = await historyResponse.json<AssignmentHistoryResponse>();
    expect(history.attempts[0]?.latestScoreRevision).toMatchObject({
      attemptId: choiceCAttempt.attemptId,
      revisionNumber: 1,
      previousTotalScore: 0,
      amendedTotalScore: 1,
    });
    expect(history.attempts[0]?.items[0]).toMatchObject({
      itemId: "item-1",
      score: 1,
      maxScore: 1,
      baseScore: 0,
      baseMaxScore: 1,
      scoreAmended: true,
      scoreAmendmentIds: [correction.amendment.id],
    });
    expect(history.attempts[0]?.latestScoreRevision?.applications[0]?.responseEvidenceEventId).toBe(
      "aev_choice_c_latest",
    );

    const exportResponse = await getJson(
      `/api/instructor/assignments/${assignmentId}/score-amendments/export`,
    );
    expect(exportResponse.status).toBe(200);
    const exported = await exportResponse.json<ScoreAmendmentEvidenceExportResponse>();
    expect(exported.amendments).toHaveLength(1);
    expect(exported.revisions).toHaveLength(2);
    expect(exported.revisions.flatMap((revision) => revision.applications)).toHaveLength(2);
    expect(
      exported.revisions
        .flatMap((revision) => revision.applications)
        .map((application) => application.responseEvidenceEventId)
        .sort((left, right) => (left ?? "").localeCompare(right ?? "")),
    ).toEqual(["aev_choice_a_latest", "aev_choice_c_latest"]);

    const csvResponse = await getJson(
      `/api/instructor/assignments/${assignmentId}/score-amendments/export?format=csv`,
    );
    expect(csvResponse.status).toBe(200);
    expect(csvResponse.headers.get("content-type")).toContain("text/csv");
    const csv = await csvResponse.text();
    expect(csv).toContain("assignment_id,amendment_id");
    expect(csv).toContain(correction.amendment.id);
    expect(csv).toContain("choice-c");
    expect(csv).toContain("aev_choice_c_latest");

    const deactivateResponse = await postJson(
      `/api/instructor/assignments/${assignmentId}/score-amendments/${correction.amendment.id}/deactivate`,
      {
        actor: {
          role: "instructor",
          actorId: "instructor_score",
          displayName: "Score Instructor",
        },
        reason: "Question restored after review.",
      },
    );
    expect(deactivateResponse.status).toBe(200);
    const deactivation = await deactivateResponse.json<DeactivateScoreAmendmentResponse>();
    expect(deactivation).toMatchObject({
      revertedAttemptCount: 2,
      revisionCount: 2,
      amendment: {
        id: correction.amendment.id,
        status: "inactive",
        deactivatedReason: "Question restored after review.",
        deactivatedBy: {
          actorId: "instructor_score",
        },
      },
    });

    const restoredResults = await HARBOR_DB.prepare(
      "SELECT attempt_id, status, total_score, max_score, passed, test_outcome_variables_json FROM attempt_results ORDER BY attempt_id",
    ).all<{
      attempt_id: string;
      status: string;
      total_score: number;
      max_score: number;
      passed: number | null;
      test_outcome_variables_json: string;
    }>();
    expect(
      new Map(
        restoredResults.results.map((row) => [
          row.attempt_id,
          {
            status: row.status,
            totalScore: row.total_score,
            maxScore: row.max_score,
            passed: row.passed,
            outcomes: JSON.parse(row.test_outcome_variables_json),
          },
        ]),
      ),
    ).toEqual(
      new Map([
        [
          choiceAAttempt.attemptId,
          {
            status: "rescored",
            totalScore: 1,
            maxScore: 1,
            passed: null,
            outcomes: [
              {
                identifier: "SCORE",
                value: 1,
              },
              {
                identifier: "MAXSCORE",
                value: 1,
              },
            ],
          },
        ],
        [
          choiceCAttempt.attemptId,
          {
            status: "rescored",
            totalScore: 0,
            maxScore: 1,
            passed: null,
            outcomes: [
              {
                identifier: "SCORE",
                value: 0,
              },
              {
                identifier: "MAXSCORE",
                value: 1,
              },
            ],
          },
        ],
      ]),
    );

    const restoredItemRows = await HARBOR_DB.prepare(
      "SELECT response_summary_text, score, max_score, base_score, base_max_score, score_amended, score_amendment_ids_json FROM attempt_result_items ORDER BY response_summary_text",
    ).all<{
      response_summary_text: string;
      score: number;
      max_score: number;
      base_score: number;
      base_max_score: number;
      score_amended: number;
      score_amendment_ids_json: string;
    }>();
    expect(restoredItemRows.results.map((row) => row.score)).toEqual([1, 0]);
    expect(restoredItemRows.results.map((row) => row.base_score)).toEqual([1, 0]);
    expect(restoredItemRows.results.every((row) => row.score_amended === 0)).toBe(true);
    expect(restoredItemRows.results.every((row) => row.score_amendment_ids_json === "[]")).toBe(
      true,
    );

    const restoredRevisionCount = await HARBOR_DB.prepare(
      "SELECT COUNT(*) AS count FROM result_score_revisions",
    ).first<{ count: number }>();
    const restoredApplicationCount = await HARBOR_DB.prepare(
      "SELECT COUNT(*) AS count FROM score_amendment_applications",
    ).first<{ count: number }>();
    expect(restoredRevisionCount?.count).toBe(4);
    expect(restoredApplicationCount?.count).toBe(4);

    const restoredResultsResponse = await getJson(
      `/api/instructor/assignments/${assignmentId}/results`,
    );
    expect(restoredResultsResponse.status).toBe(200);
    const restoredInstructorResults =
      await restoredResultsResponse.json<InstructorAssignmentResultsResponse>();
    const restoredChoiceCResult = restoredInstructorResults.rows.find(
      (row) => row.learner.displayName === "Choice C Learner",
    );
    expect(restoredChoiceCResult?.latestScoreRevision).toMatchObject({
      attemptId: choiceCAttempt.attemptId,
      revisionNumber: 2,
      previousTotalScore: 1,
      amendedTotalScore: 0,
      reason: "Score amendment deactivated: Question restored after review.",
    });
    expect(restoredChoiceCResult?.latestScoreRevision?.applications[0]?.amendmentId).toBe(
      correction.amendment.id,
    );

    const inactiveListResponse = await getJson(
      `/api/instructor/assignments/${assignmentId}/score-amendments`,
    );
    expect(inactiveListResponse.status).toBe(200);
    const inactiveList = await inactiveListResponse.json<ScoreAmendmentsResponse>();
    expect(inactiveList.amendments[0]).toMatchObject({
      id: correction.amendment.id,
      status: "inactive",
      deactivatedReason: "Question restored after review.",
      appliedAttemptCount: 2,
    });
  });
});

const actor = { role: "instructor", actorId: "course-lead", displayName: "Course Lead" };
const reason = "Two interpretations of the denominator are defensible";
const addChoice = {
  actor,
  reason,
  itemId: "item-1",
  action: "accept-additional-response",
  responseMatchText: "choice-c",
};
const replaceKey = { ...addChoice, action: "set-correct-response" };
const everyone = { actor, reason, itemId: "item-1", action: "award-full-credit" };
const exclude = { actor, reason, itemId: "item-1", action: "exclude-from-score" };

async function examWithResponses() {
  const db = getTestEnv().HARBOR_DB;
  const learners = await Promise.all(
    ["Original", "Alternate", "Other", "Omitted", "Makeup"].map((name) =>
      createLearner(name, name),
    ),
  );
  const { assignmentId, published } = await createExam(learners);
  async function submit(index: number, choice: string | null, originalCredit: number) {
    const learner = learners[index];
    const { attemptId } = await createAssignedAttempt({
      assignmentId,
      assessmentVersionId: published.assessmentVersionId,
      learnerId: learner.id,
      displayName: learner.displayName,
    });
    const { resultId } = await seedScoredResult({
      attemptId,
      assessmentVersionId: published.assessmentVersionId,
      assignmentId,
      responseSummary: choice ?? "",
      score: originalCredit,
      maxScore: 1,
    });
    // Deliberately ambiguous summaries. Only the response record can distinguish these answers.
    await db.batch([
      db
        .prepare(
          "UPDATE attempt_result_items SET response_summary_text='same label', answered=?,response_variables_json=? WHERE attempt_result_id=?",
        )
        .bind(
          choice ? 1 : 0,
          JSON.stringify([
            { identifier: "duration", value: 3 },
            { identifier: "RESPONSE", value: choice },
            { identifier: "numAttempts", value: 1 },
          ]),
          resultId,
        ),
      db
        .prepare(`INSERT INTO attempt_result_items (id, attempt_result_id, item_position, item_id, item_identifier, item_title, answered, response_variables_json, score, max_score, outcome_variables_json, created_at)
      VALUES (?,?,1,'item-2','item-2','Second question',1,'[{"identifier":"RESPONSE","value":"B"}]',0,1,'[]',?)`)
        .bind("second_" + resultId, resultId, new Date().toISOString()),
      db.prepare("UPDATE attempt_results SET max_score=2 WHERE id=?").bind(resultId),
    ]);
    return { resultId, attemptId };
  }
  const attempts = [
    await submit(0, "choice-a", 1),
    await submit(1, "choice-c", 0),
    await submit(2, "B", 0),
    await submit(3, null, 0),
  ];
  const url = "/api/instructor/assignments/" + assignmentId + "/score-amendments";
  async function scores() {
    return Promise.all(
      attempts.map(async (a) => {
        const row = await db
          .prepare("SELECT total_score,max_score FROM attempt_results WHERE id=?")
          .bind(a.resultId)
          .first();
        return [row?.total_score, row?.max_score];
      }),
    );
  }
  async function apply(body: object) {
    const response = await postJson(url, body);
    expect(response.status).toBe(201);
    return response.json<CreateScoreAmendmentResponse>();
  }
  async function undo(id: string) {
    const response = await postJson(url + "/" + id + "/deactivate", {
      actor,
      reason: "Faculty verified the previous rule",
    });
    expect(response.status).toBe(200);
  }
  return { db, url, scores, attempts, submit, apply, undo, assignmentId };
}

describe("single-choice corrections against pinned responses", () => {
  it.each([
    {
      command: addChoice,
      expected: [
        [1, 2],
        [1, 2],
        [0, 2],
        [0, 2],
      ],
    },
    {
      command: replaceKey,
      expected: [
        [0, 2],
        [1, 2],
        [0, 2],
        [0, 2],
      ],
    },
    {
      command: everyone,
      expected: [
        [1, 2],
        [1, 2],
        [1, 2],
        [1, 2],
      ],
    },
    {
      command: exclude,
      expected: [
        [0, 1],
        [0, 1],
        [0, 1],
        [0, 1],
      ],
    },
  ])(
    "previews, applies and reverses $command.action for original, alternate, other and omitted answers",
    async ({ command, expected }) => {
      const { url, scores, attempts, apply, undo, db } = await examWithResponses();
      const original = [
        [1, 2],
        [0, 2],
        [0, 2],
        [0, 2],
      ];
      const response = await postJson(url + "/preview", command);
      expect(response.status).toBe(200);
      const preview = await response.json<ScoreAmendmentPreviewResponse>();
      expect(
        attempts.map(({ attemptId }) => {
          const row = preview.attempts.find((a) => a.attemptId === attemptId);
          return [row?.amendedTotalScore, row?.amendedMaxScore];
        }),
      ).toEqual(expected);
      expect(await scores()).toEqual(original);
      expect(await db.prepare("SELECT COUNT(*) FROM score_amendments").first("COUNT(*)")).toBe(0);
      const { amendment } = await apply(command);
      expect(await scores()).toEqual(expected);
      await undo(amendment.id);
      expect(await scores()).toEqual(original);
    },
  );

  it("unwinds one rule at a time and keeps corrections on other questions, including for makeup attempts", async () => {
    const { url, apply, undo, submit, db, scores } = await examWithResponses();
    const first = await apply(addChoice);
    const second = await apply({ ...everyone, itemId: "item-2" });
    const replacement = await apply(replaceKey);
    expect(await scores()).toEqual([
      [1, 2],
      [2, 2],
      [1, 2],
      [1, 2],
    ]);
    const preview = await (
      await postJson(url + "/preview?reverseId=" + replacement.amendment.id, replaceKey)
    ).json<ScoreAmendmentPreviewResponse>();
    expect(preview.attempts.find((a) => a.learnerName === "Original")?.amendedTotalScore).toBe(2);
    await undo(replacement.amendment.id);
    expect(await scores()).toEqual([
      [2, 2],
      [2, 2],
      [1, 2],
      [1, 2],
    ]);
    const makeup = await submit(4, "choice-c", 0);
    await applyActiveScoreAmendmentsForAttemptResult({ db, attemptResultId: makeup.resultId });
    expect(
      await db
        .prepare("SELECT total_score FROM attempt_results WHERE id=?")
        .bind(makeup.resultId)
        .first("total_score"),
    ).toBe(2);
    await undo(first.amendment.id);
    expect(await scores()).toEqual([
      [2, 2],
      [1, 2],
      [1, 2],
      [1, 2],
    ]);
    await undo(second.amendment.id);
    expect(await scores()).toEqual([
      [1, 2],
      [0, 2],
      [0, 2],
      [0, 2],
    ]);
  });

  it("rejects invalid requests and incomplete evidence before mutating even the first attempt", async () => {
    const { db, url, scores, attempts } = await examWithResponses();
    for (const invalid of [
      { responseMatchText: "same label" },
      { responseMatchText: "CHOICE-C" },
      { responseMatchText: "choice-a" },
      { reason: "  " },
      { responseMatchText: null },
    ]) {
      expect((await postJson(url, { ...addChoice, ...invalid })).status).toBe(400);
    }
    const id = attempts[2].resultId;
    await db.prepare("UPDATE attempt_results SET passed=1 WHERE id=?").bind(id).run();
    expect((await postJson(url, addChoice)).status).toBe(409);
    await db
      .prepare("UPDATE attempt_results SET passed=NULL,total_score=7 WHERE id=?")
      .bind(id)
      .run();
    expect((await postJson(url, addChoice)).status).toBe(409);
    await db.prepare("UPDATE attempt_results SET total_score=0 WHERE id=?").bind(id).run();
    await db
      .prepare(
        "UPDATE attempt_result_items SET response_variables_json='[]' WHERE attempt_result_id=? AND item_id='item-1'",
      )
      .bind(id)
      .run();
    expect((await postJson(url, addChoice)).status).toBe(409);
    expect(await scores()).toEqual([
      [1, 2],
      [0, 2],
      [0, 2],
      [0, 2],
    ]);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM score_amendments").first("n")).toBe(0);
  });

  it("refuses weights inconsistent with the delivered item and summary-only results even when the displayed choice looks correct", async () => {
    const { db, attempts, url } = await examWithResponses();
    const id = attempts[1].resultId;
    await db
      .prepare(
        "UPDATE attempt_result_items SET max_score=2 WHERE attempt_result_id=? AND item_id='item-1'",
      )
      .bind(id)
      .run();
    await db.prepare("UPDATE attempt_results SET max_score=3 WHERE id=?").bind(id).run();
    expect((await postJson(url, everyone)).status).toBe(409);
    await db
      .prepare(
        "UPDATE attempt_result_items SET max_score=1 WHERE attempt_result_id=? AND item_id='item-1'",
      )
      .bind(id)
      .run();
    await db
      .prepare(
        "UPDATE attempt_results SET max_score=2, summary_source='submission-summary' WHERE id=?",
      )
      .bind(id)
      .run();
    expect((await postJson(url, replaceKey)).status).toBe(409);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM result_score_revisions").first("n")).toBe(0);
  });

  it("keeps a positive denominator and the previous exclusion when the last item is removed", async () => {
    const { url, apply, scores } = await examWithResponses();
    await apply(exclude);
    const last = { ...exclude, itemId: "item-2" };
    expect((await postJson(url + "/preview", last)).status).toBe(409);
    expect((await postJson(url, last)).status).toBe(409);
    expect(await scores()).toEqual([
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
    ]);
  });
});

it("reconciles all 80 attempts in the 40-point exam example, including learners losing credit", async () => {
  const db = getTestEnv().HARBOR_DB;
  const groups = [
    { choice: "choice-a", count: 36, credit: 1 },
    { choice: "choice-c", count: 32, credit: 0 },
    { choice: "B", count: 6, credit: 0 },
    { choice: "D", count: 6, credit: 0 },
  ];
  const cohort = groups.flatMap((group) => Array.from({ length: group.count }, () => group));
  const learners = await Promise.all(
    cohort.map((_, i) => createLearner("cohort-" + i, "Candidate " + i)),
  );
  const { assignmentId, published } = await createExam(learners, 40);
  const url = "/api/instructor/assignments/" + assignmentId + "/score-amendments";
  // Everyone starts with 30/40. The other 39 items contain either 29 or 30 earned points.
  for (const [i, { choice, credit }] of cohort.entries()) {
    const attempt = {
      assignmentId,
      assessmentVersionId: published.assessmentVersionId,
      learnerId: learners[i].id,
      displayName: learners[i].displayName,
    };
    const { attemptId } = await createAssignedAttempt(attempt);
    const { resultId } = await seedScoredResult({
      ...attempt,
      attemptId,
      responseSummary: choice,
      score: credit,
      maxScore: 1,
    });
    await db.batch([
      db
        .prepare(`WITH RECURSIVE seq(n) AS (SELECT 2 UNION ALL SELECT n+1 FROM seq WHERE n<40)
      INSERT INTO attempt_result_items (id,attempt_result_id,item_position,item_id,item_identifier,item_title,answered,score,max_score,outcome_variables_json,created_at)
      SELECT ?||'-'||n,?,n-1,'item-'||n,'item-'||n,'Question '||n,1,CASE WHEN n=8 THEN ? WHEN n=32 THEN ? ELSE n<=? END,1,'[]',? FROM seq`)
        .bind(
          resultId,
          resultId,
          i < 28 ? 1 : 0,
          i < 28 ? 0 : 1,
          credit ? 30 : 31,
          new Date().toISOString(),
        ),
      db
        .prepare("UPDATE attempt_results SET total_score=30,max_score=40 WHERE id=?")
        .bind(resultId),
    ]);
  }
  for (const [command, distribution] of [
    [addChoice, { "30/40": 48, "31/40": 32 }],
    [replaceKey, { "29/40": 36, "30/40": 12, "31/40": 32 }],
    [everyone, { "30/40": 36, "31/40": 44 }],
    [exclude, { "29/39": 36, "30/39": 44 }],
  ] as const) {
    const response = await postJson(url + "/preview", command);
    expect(response.status).toBe(200);
    const { attempts } = await response.json<ScoreAmendmentPreviewResponse>();
    expect(attempts).toHaveLength(80);
    const counts: Record<string, number> = {};
    for (const a of attempts) {
      const key = a.amendedTotalScore + "/" + a.amendedMaxScore;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    expect(counts).toEqual(distribution);
  }
  expect((await postJson(url, addChoice)).status).toBe(201);
  expect(
    await db
      .prepare(
        "SELECT AVG(total_score)*100/40 AS mean,COUNT(*) AS n FROM attempt_results WHERE status='rescored'",
      )
      .first(),
  ).toEqual({ mean: 76, n: 80 });
  const reporting = "/api/instructor/assignments/" + assignmentId + "/reporting";
  const report = await (await getJson(reporting)).json<InstructorAssignmentReportingResponse>();
  expect(report.itemAnalysis.find((row) => row.itemId === "item-1")).toMatchObject({
    scoredCount: 80,
    fullCreditCount: 68,
    averagePercent: 85,
    amendedCount: 80,
  });
  expect(report.itemAnalysis.find((row) => row.itemId === "item-2")?.amendedCount).toBe(0);
  const csv = await (await getJson(reporting + "?format=csv&type=items")).text();
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  const item = rows.find((row) => row.startsWith("item-1,"))?.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  const value = (name: string) => item?.[header.split(",").indexOf(name)];
  expect(value("full_credit_count")).toBe("68");
  // Equal original totals hide a perfect inverse relationship with the other 39 items.
  // After the change, the 2x2 counts for credit vs remaining score (29, 30) are
  // (36, 32) for correct and (0, 12) for incorrect.
  expect(value("original_comparison_count")).toBe("80");
  expect(value("current_comparison_count")).toBe("80");
  expect(Number(value("original_point_biserial"))).toBeCloseTo(-1, 12);
  expect(Number(value("current_point_biserial"))).toBeCloseTo(-0.37998029782867415, 12);
  const review = await (
    await getJson("/api/instructor/assignments/" + assignmentId + "/exam-review")
  ).json<ExamReview>();
  expect(review.attemptCount).toBe(80);
  expect(review.items.find((i) => i.analysis.itemId === "item-1")).toMatchObject({
    state: "open",
    reasons: ["correlation", "adjustment"],
    analysis: {
      original: { fullCredit: 36, pointBiserial: expect.closeTo(-1, 12) },
      current: { fullCredit: 68, pointBiserial: expect.closeTo(-0.37998029782867415, 12) },
    },
  });
  const path = "/api/instructor/assignments/" + assignmentId + "/exam-review";
  for (const command of [
    { type: "criteria", criteria: { maxCorrectPercent: null, belowCorrelation: null } },
    { type: "decision", itemId: "item-8", rationale: "Private key check", nextUse: "reteach" },
    { type: "decision", itemId: "item-1", rationale: "Private wording", nextUse: "revise" },
    { type: "finish" },
  ])
    expect((await postJson(path, command)).status).toBe(200);
  const approved = await postJson(path.replace("exam-review", "performance-report"), {
    summary: "Block 2",
    summaries: ["Two readings were defensible.", "Review confidence intervals."],
  });
  expect(approved.status, await approved.clone().text()).toBe(200);
  const { editions } = await approved.json<PerformanceWorkspace>();
  expect(editions[0].report).toMatchObject({
    submissions: 80,
    original: { mean: 75, points: 40 },
    final: { mean: expect.closeTo(76, 10), points: 40 },
    increased: 32,
    uniformGain: 1,
    unchanged: 48,
    decreased: 0,
    decisions: [
      {
        original: { fullCredit: 36 },
        final: { fullCredit: 68 },
        summary: "Two readings were defensible.",
      },
      {
        original: { fullCredit: 28 },
        final: { fullCredit: 28 },
        scoring: "Kept original scoring.",
      },
    ],
  });
  expect(JSON.stringify(editions)).not.toMatch(/Private|choice-c|Candidate|learnerId/);
}, 30000);

describe("faculty exam review with real score revisions", () => {
  const keep = {
    type: "decision",
    itemId: "item-1",
    rationale: "Verified denominator",
    nextUse: "reteach",
  };
  const disable = {
    type: "criteria",
    criteria: { maxCorrectPercent: null, belowCorrelation: null },
  };
  const flag = { type: "flag", itemId: "item-1", summary: "Private challenge about denominator" };
  const finish = { type: "finish" };
  it("imports the approved Author form, releases Jo and Ren, excludes five points and reverses without rewriting committee copies", async ({
    onTestFinished,
  }) => {
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const db = getTestEnv().HARBOR_DB,
      zip = new JSZip();
    zip.file("assessment.xml", standard0);
    zip.file("imsmanifest.xml", standard1);
    zip.file("items/item-03388ab5-b028-42d4-b1a0-c493814443b9-r1.xml", standard2);
    zip.file("items/item-275fc332-c06c-4819-8f49-e0e7e34fe33d-r1.xml", standard3);
    zip.file("items/item-5ce76866-cd9c-46c9-b617-4f6eba356b78-r1.xml", standard4);
    zip.file("items/item-e9fa034d-bad3-455a-9a6a-5cb39e2780f1-r1.xml", standard5);

    const secret = (env as unknown as { QFLOW_HANDOFF_SECRET: string }).QFLOW_HANDOFF_SECRET;
    const reader = crypto.randomUUID(),
      tenant = crypto.randomUUID(),
      assessment = crypto.randomUUID();
    const now = new Date().toISOString();
    await db.batch([
      db
        .prepare("INSERT INTO qflow_tenant_links VALUES(?,?,?,'active',?,NULL,?,?)")
        .bind(crypto.randomUUID(), tenant, SCORE_AMENDMENTS_TENANT_ID, now, now, now),
      db
        .prepare(
          "INSERT OR IGNORE INTO tenant_feature_entitlements (id,tenant_id,feature_key,status,effective_at,expires_at,granted_by,reason,created_at,updated_at) VALUES(?,?,'qflow_publish','active',?,NULL,'test','test',?,?)",
        )
        .bind(crypto.randomUUID(), SCORE_AMENDMENTS_TENANT_ID, now, now, now),
    ]);
    const publish = async (include = true) => {
      const bytes = await zip.generateAsync({ type: "uint8array" });
      const publish = "qflow-" + crypto.randomUUID();
      const packageUrl = "https://qflow.local/api/assessments/" + assessment + "/package";
      network.use(
        http.get(
          packageUrl,
          () =>
            new Response(new Uint8Array(bytes), { headers: { "content-type": "application/zip" } }),
        ),
      );
      async function signed(path: string, data: object) {
        const body = JSON.stringify(data);
        return new Request("https://harbor.local/internal/qflow/" + path, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-harbor-qflow-signature": await signHmacSha256Hex(secret, body),
          },
          body,
        });
      }
      const request = await signed("publish", {
        ...(include
          ? {
              followUp: {
                version: 1,
                edition: "b8ec487d-3c2e-458b-a4d9-dd17f953c69c",
                approved: now,
                reviewer: reader,
                tasks: [
                  {
                    scope: "overall",
                    index: 0,
                    activity: {
                      title: "Ledger clinic",
                      why: "Review",
                      action: "Bring workbook",
                      resource: "https://example.org/ledger",
                      criteria: "Private checklist",
                      days: 7,
                      contact: "Tutor",
                      retry: "Return next week",
                      verifier: "Supervisor",
                    },
                  },
                ],
              },
            }
          : {}),
        publishId: publish,
        qflowTenantId: tenant,
        qflowAssessmentId: assessment,
        packageUrl,
        actorId: reader,
        issuedAt: now,
      });
      const publishedResponse = await qflowPublish({
        request,
        url: new URL(request.url),
        env: { ...getTestEnv(), QFLOW_HANDOFF_SECRET: secret, QFLOW_RUNNER_KEY: "runner-test-key" },
      });
      return publishedResponse;
    };
    const response = await publish();
    expect(response.status, await response.clone().text()).toBe(201);
    const learners = await Promise.all(["Jo", "Ren"].map((name) => createLearner(name, name)));
    const { assignmentId, published } = await createExam(
      learners,
      4,
      "standards",
      (await response.json<QflowPublishResponse>()).version,
    );
    const assessmentVersionId = published.assessmentVersionId;
    const inventory = await db
      .prepare(
        "SELECT item_id,max_score FROM assessment_item_metadata WHERE assessment_version_id=?",
      )
      .bind(assessmentVersionId)
      .all<{ item_id: string; max_score: number }>();
    const itemId = inventory.results.find((i) => i.max_score === 5)!.item_id;
    const bucket = getTestEnv().CONTENT_BUCKET;
    const manifestKey = await db
      .prepare("SELECT manifest_object_key FROM assessment_versions WHERE id=?")
      .bind(assessmentVersionId)
      .first<string>("manifest_object_key");
    const manifest = await (await bucket.get(manifestKey!))!.json<DeliveryManifest>();
    expect(JSON.stringify(manifest)).not.toContain("qflow-standard");
    for (const resource of Object.values(manifest.items)) {
      const delivery = await bucket.get(resource.deliveryObjectKey!);
      expect(await delivery!.text()).not.toContain("qflow-standard");
    }

    const attempts: string[] = [];
    for (const [n, user] of learners.entries()) {
      const { attemptId } = await createAssignedAttempt({
        assignmentId,
        assessmentVersionId,
        learnerId: user.id,
        displayName: user.displayName,
      });
      attempts.push(attemptId);
      const scored = await scoreSubmissionWithAuthoritativeQti({
        bucket,
        manifest,
        scoredAt: now,
        materialization: {
          itemOrder: manifest.itemOrder,
          testState: null,
          partStates: {},
          sectionStates: {},
          items: Object.fromEntries(
            inventory.results.map(({ item_id: id, max_score }) => [
              id,
              {
                itemId: id,
                itemIdentifier: id,
                itemTitle: id,
                capturedAt: now,
                responseVariables: [
                  {
                    identifier: "RESPONSE",
                    value: [65, n ? 5 : 4].includes(max_score) ? "a" : "b",
                  },
                ],
                outcomeVariables: [],
                validationMessages: [],
              },
            ]),
          ),
        },
      });
      const credit = (id: string) =>
        Number(scored.items[id].outcomeVariables.find((v) => v.identifier === "SCORE")?.value);
      const total = manifest.itemOrder.reduce((a, id) => a + credit(id), 0);
      expect(total).toBe(n ? 70 : 69);
      const { resultId } = await seedScoredResult({
        assignmentId,
        assessmentVersionId,
        attemptId,
        responseSummary: "",
        score: total,
        maxScore: 100,
      });
      await db
        .prepare("DELETE FROM attempt_result_items WHERE attempt_result_id=?")
        .bind(resultId)
        .run();
      // Learner order differs. Both earn 65, Jo earns another four, Ren another five.
      for (const [position, item] of (n
        ? inventory.results.reverse()
        : inventory.results
      ).entries()) {
        await db
          .prepare(
            "INSERT INTO attempt_result_items(id,attempt_result_id,item_position,item_id,item_identifier,item_title,answered,response_variables_json,score,max_score,outcome_variables_json,created_at) VALUES(?,?,?,?,?,'Question',1,?,?,?,'[]',?)",
          )
          .bind(
            resultId + position,
            resultId,
            position,
            item.item_id,
            item.item_id,
            JSON.stringify(scored.items[item.item_id].responseVariables),
            credit(item.item_id),
            item.max_score,
            new Date().toISOString(),
          )
          .run();
      }
      await applyActiveScoreAmendmentsForAttemptResult({ db, attemptResultId: resultId });
    }
    const base = "/api/instructor/assignments/" + assignmentId,
      review = base + "/exam-review",
      report = base + "/performance-report",
      corrections = base + "/score-amendments";
    const history = async (n: number) =>
      (
        await (
          await getJson("/api/attempts/" + attempts[n] + "/history")
        ).json<AssignmentHistoryResponse>()
      ).attempts[0];
    const post = async (path: string, body: object, status = 200) => {
      const response = await postJson(path, body);
      expect(response.status, await response.clone().text()).toBe(status);
      return response;
    };
    const path = base + "/follow-up";
    const list = async () =>
      (await getJson(path)).json<import("@harbor/attempt-protocol").Worklist>();
    const advisor = await createLearner("Coach", "Coach");
    await db.batch([
      db
        .prepare("INSERT INTO sections VALUES('cohort',?,'sis','cohort','Cohort','now','now')")
        .bind(SCORE_AMENDMENTS_TENANT_ID),
      db.prepare("INSERT INTO advising_courses VALUES('cohort',?,'2098-09-01')").bind(assignmentId),
      db.prepare("INSERT INTO advising_staff VALUES('cohort',?,'lead')").bind(advisor.id),
      ...learners.map((l) =>
        db
          .prepare(
            "INSERT INTO section_memberships VALUES(?,'cohort',?,'student','active','now','now')",
          )
          .bind(crypto.randomUUID(), l.id),
      ),
    ]);
    vi.useFakeTimers({ toFake: ["Date"] });
    const cookies: string[] = [];
    const date = async (day: string) => {
      vi.setSystemTime(new Date("2098-09-" + day + "T14:00:00Z"));
      cookies.splice(
        0,
        cookies.length,
        ...(await Promise.all(
          [...learners, advisor].map(async ({ displayName: subject }) => {
            const identity = {
              db,
              tenantId: SCORE_AMENDMENTS_TENANT_ID,
              providerKind: "institutional-sso" as const,
              issuer: "https://institution.harbor.local",
              subject,
              displayName: subject,
              email: subject + "@example.edu",
            };
            const learner = await ensureLearnerIdentity(identity);
            const session = await createHarborSession({ ...identity, learner });
            return buildSessionCookieHeader(
              session.id,
              env.BOOTSTRAP_SIGNING_SECRET,
              session.expiresAt,
            );
          }),
        )),
      );
    };
    await date("08");
    const advise = async <T = import("@harbor/attempt-protocol").Queue>(
      action: string,
      as = 2,
      input: object = {},
      status = 200,
    ) => {
      const r = await workerExports.default.fetch(
        new Request("https://harbor.local/api/advising", {
          method: "POST",
          headers: { "content-type": "application/json", cookie: cookies[as] },
          body: JSON.stringify({ program: "cohort", action, ...input }),
        }),
      );
      expect(r.status, await r.clone().text()).toBe(status);
      return r.json<T>();
    };
    const inbox = async (n = 0) =>
      (await advise<import("@harbor/attempt-protocol").AdvisingHome>("home", n)).followUp;
    const advisee = async (n = 0) =>
      (await advise("queue")).students.find((s) => s.id === learners[n].id)!;
    await advise("enable", 2, { rule: { kind: "Overdue", days: 1 } });
    expect(await inbox()).toEqual([]);
    expect(JSON.stringify(await advise("queue"))).not.toContain("Ledger clinic");
    const visit = (n: number, as = n) =>
      workerExports.default.fetch(
        new Request("https://harbor.local/api/attempts/" + attempts[n] + "/history", {
          headers: { cookie: cookies[as] },
        }),
      );
    const student = async (n: number) => (await visit(n)).json<AssignmentHistoryResponse>();
    const dashboard = async () =>
      (
        await (
          await getJson(base + "/reporting")
        ).json<import("@harbor/attempt-protocol").InstructorAssignmentReportingResponse>()
      ).rosterSummary.map((r) => r.standardState);
    expect(await dashboard()).toEqual(["Below", "Meets"]);
    const jo = (await list()).rows[0];
    expect(jo).toMatchObject({ name: "Jo", status: "Proposed" });
    const release = {
      action: "Release",
      key: jo.key,
      learner: jo.learner,
      due: "2098-09-16",
      note: "Private annotation",
    };
    await post(path, release, 409);
    expect((await student(0)).followUp).toBeUndefined();
    expect((await history(0)).releases).toBeUndefined();
    expect((await (await getJson(report)).json<PerformanceWorkspace>()).draft.passing).toContain(
      "suppressed",
    );
    await db
      .prepare("INSERT INTO competency_reporting_policy VALUES (?,2)")
      .bind(SCORE_AMENDMENTS_TENANT_ID)
      .run();
    await post(review, disable);
    await post(review, finish);
    const first = (await (await post(report, { release: true })).json<PerformanceWorkspace>())
      .editions[0].report;
    expect((await history(0)).releases?.[0].decision.state).toBe("Below");
    await date("09");
    await post(path, release);
    const [open] = await inbox();
    expect(open).toMatchObject({ group: "Open", due: "2098-09-16", overdue: false });
    expect((await advisee()).plans).toHaveLength(1);
    const detail = await advise<import("@harbor/attempt-protocol").TaskDetail>("detail", 0, {
      id: open.id,
    });
    expect(JSON.stringify(detail)).not.toMatch(/Private|criteria|earned|scores|actor|owner/);
    for (const action of ["print", "detail", "acknowledgeTask"])
      await advise(action, 1, { id: open.id, message: detail.message }, 403);
    await advise("acknowledgeTask", 0, { id: open.id, message: detail.message });
    expect((await advisee()).plans[0].verified).toBeNull();
    await date("15");
    await post(path, {
      ...release,
      action: "Extend",
      due: "2098-09-23",
      reason: "Private schedule",
    });
    await date("17");
    expect((await advisee()).reasons).toEqual([]);
    expect(await inbox()).toMatchObject([{ id: open.id, due: "2098-09-23", overdue: false }]);
    await date("24");
    expect((await inbox())[0].overdue).toBe(true);
    expect((await advisee()).reasons).toMatchObject([
      { plan: { due: "2098-09-23", exam: { zone: "America/New_York" } } },
    ]);
    await advise("Follow up", 2, {
      learner: jo.learner,
      owner: advisor.id,
      due: "2098-09-28",
      note: "Private outreach",
    });
    await date("25");
    expect((await visit(0, 1)).status).toBe(403);
    expect(await (await getJson("/api/attempts/" + attempts[0] + "/history")).text()).not.toContain(
      "Ledger clinic",
    );
    const copy = (await student(0)).followUp!;
    expect(copy[0]).toMatchObject({ title: "Ledger clinic", status: "Open" });
    expect(JSON.stringify(copy)).not.toMatch(/Private|learner_id|scores/);
    expect((await student(1)).followUp).toBeUndefined();
    await post(path, { ...release, due: "2098-09-23", action: "Verified" });
    expect(await inbox()).toMatchObject([{ group: "Past", status: "Verified" }]);
    expect(await advisee()).toMatchObject({
      status: "Resolved",
      reasons: [],
      history: [{ note: "Private outreach" }],
    });
    expect(JSON.stringify(await advise("print", 0, { id: open.id }))).not.toMatch(
      /Private|criteria|earned|scores/,
    );
    expect((await advise<{ csv: string }>("export")).csv).not.toContain(jo.learner);
    const preview = await (
      await post(corrections + "/preview", { ...exclude, itemId })
    ).json<ScoreAmendmentPreviewResponse>();
    expect(
      preview.attempts
        .map((a) => [
          a.decision?.before.state,
          a.decision?.after.state,
          a.decision?.after.requirements[0].boundary,
        ])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ["Below", "Meets", "66.5"],
      ["Meets", "Below", "66.5"],
    ]);
    expect(
      preview.attempts
        .map((a) => a.decision?.followUp)
        .sort((a, b) => String(a).localeCompare(String(b))),
    ).toEqual(["New assignment · Ledger clinic", "Review withdrawal · Ledger clinic"]);
    expect((await student(0)).followUp?.[0].status).toBe("Verified");
    expect((await history(1)).releases).toHaveLength(1);
    const { amendment } = await (
      await post(corrections, { ...exclude, itemId }, 201)
    ).json<CreateScoreAmendmentResponse>();
    expect((await history(0)).releases?.[0].decision.state).toBe("Below");
    expect(await dashboard()).toEqual(["Meets", "Below"]);
    expect((await student(0)).followUp?.[0].status).toContain("Paused");
    expect(await advisee()).toMatchObject({
      status: "Follow-up",
      reasons: [],
      plans: [{ exam: { group: "Paused", review: { reason: "Review withdrawal" } } }],
    });
    await advise("acknowledgeTask", 0, { id: open.id, message: detail.message }, 403);
    await post(path, { ...release, action: "Withdraw", reason: "Now meets" }, 409);
    await post(review, { ...keep, itemId });
    await post(review, finish);
    const second = (await (await post(report, { release: true })).json<PerformanceWorkspace>())
      .editions[0].report;
    await post(path, { ...release, action: "Withdraw", reason: "Now meets" });
    expect((await student(0)).followUp?.[0].history.map((h) => h.status)).toEqual([
      "Open",
      "Open",
      "Verified",
      "Withdrawn",
    ]);
    await post(path, { ...release, due: "2098-10-02", learner: learners[1].id });
    expect((await advisee()).plans[0].exam?.status).toBe("Withdrawn");
    expect((await advisee(1)).plans[0]).toMatchObject({ due: "2098-10-02", verified: null });
    expect((await student(1)).followUp?.[0].status).toBe("Open");
    expect(second.passing).toContain("Follow-up suppressed");
    expect(second.passing).toContain("to meets 1, to below 1");
    expect((await history(1)).releases?.map((x) => x.decision.state)).toEqual(["Below", "Meets"]);
    expect((await getJson(report + "?pdf=" + second.id)).headers.get("content-type")).toBe(
      "application/pdf",
    );
    expect(await (await getJson(corrections + "/export?format=csv")).text()).toContain(
      "69/95 requires 66.5",
    );
    await post(corrections + "/" + amendment.id + "/deactivate", {
      actor,
      reason: "Original question restored",
    });
    for (const n of [0, 1]) {
      expect((await inbox(n))[0].group).toBe("Paused");
      expect((await advisee(n)).reasons).toEqual([]);
    }
    const workspace = await (await getJson(report)).json<PerformanceWorkspace>();
    expect(workspace.editions[1].report).toEqual(first);
    expect(workspace.draft.passing).toContain("to meets 0, to below 0");
    expect((await history(0)).releases).toHaveLength(2);
    await post(review, { ...keep, itemId });
    await post(review, finish);
    await post(report, { release: true });
    await post(path, {
      ...release,
      learner: learners[1].id,
      action: "Withdraw",
      reason: "Original result restored",
    });
    await post(path, {
      ...release,
      action: "Reuse evidence",
      due: "2098-09-23",
      reason: "Original demonstration applies",
    });
    const restored = (await list()).rows;
    expect(restored.find((r) => r.status === "Verified")).toMatchObject({ learner: jo.learner });
    const verified = restored.find((r) => r.learner === jo.learner)!.history;
    expect(verified.at(-1)).toMatchObject({ due: "2098-09-23", owner: verified[0].owner });
    expect(verified.map((e) => e.status)).toEqual([
      "Open",
      "Open",
      "Verified",
      "Withdrawn",
      "Verified",
    ]);
    expect((await inbox(1))[0].status).toBe("Withdrawn");
    expect((await advisee()).plans[0].exam?.status).toBe("Verified");
    expect((await advisee(1)).plans[0].exam?.status).toBe("Withdrawn");
    await db.prepare("UPDATE competency_reporting_policy SET minimum_learners=5").run();
    expect((await getJson(report + "?pdf=" + second.id)).status).toBe(403);
    expect((await getJson(report + "?html=" + second.id)).status).toBe(403);
    expect(await db.prepare("SELECT count(*) n FROM standard_decisions").first("n")).toBe(6);
    zip.file("items/item-5ce76866-cd9c-46c9-b617-4f6eba356b78-r1.xml", amendedXml);
    const update = await publish(false);
    expect(update.status, await update.clone().text()).toBe(201);
    const plan = (await (await getJson(report)).json<PerformanceWorkspace>()).amendment;
    expect(plan).toMatchObject({ attempts: 2, from: "Overall 70%", to: "Overall 69%" });
    const amendmentBody = { action: "amend", ...plan };
    await post(report, amendmentBody, 400);
    const result = await (
      await post(report, { ...amendmentBody, reason: "Apply faculty decision to this intake" })
    ).json<PerformanceWorkspace>();
    expect(result.amendment).toBeUndefined();
    expect(result.policyHistory?.[0].edition).toBe(plan?.edition);
    expect(result.draft.standardEdition).toBe(plan?.edition);
    expect((await history(0)).releases).toHaveLength(3);
    expect((await history(0)).totalScore).toBe(69);
    expect(await db.prepare("SELECT count(*) n FROM standard_decisions").first("n")).toBe(8);
  }, 30000);
  async function reviewExam() {
    const exam = await examWithResponses();
    const base = "/api/instructor/assignments/" + exam.assignmentId;
    const path = base + "/exam-review";
    async function review(body?: object) {
      const response = body ? await postJson(path, body) : await getJson(path);
      expect(response.status, await response.clone().text()).toBe(200);
      return response.json<ExamReview>();
    }
    return { ...exam, path, base, review };
  }
  it("groups triggers, persists decisions under the staff identity and keeps notes out of ordinary reports", async () => {
    const { db, base, review, path, scores } = await reviewExam();
    const initial = await review();
    expect(initial.attemptCount).toBe(4);
    expect(initial.items[0].analysis.original).toMatchObject({
      scored: 4,
      fullCredit: 1,
      correctFraction: 0.25,
      unavailable: "No variation in remaining scores",
    });
    expect(initial.items[0].analysis.responseDistribution).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ responseSummary: "(skipped)", responseCount: 1 }),
      ]),
    );
    const flagged = await review({ ...flag, actor: { actorId: "forged" } });
    expect(flagged.items).toHaveLength(2);
    expect(flagged.items[0].reasons).toEqual(["difficulty", "manual"]);
    expect(flagged.items[0].history[0].actor.actorId).toBe("local-demo-staff");
    expect((await postJson(path, finish)).status).toBe(409);
    const before = await scores();
    await review(keep);
    const reloaded = await review();
    expect(reloaded.items[0].state).toBe("reviewed");
    expect(reloaded.items[0].history[1]).toMatchObject({
      command: keep,
      createdAt: expect.any(String),
      amendmentId: null,
    });
    expect(reloaded.items[1].state).toBe("open");
    await review({ ...keep, itemId: "item-2" });
    expect((await review(finish)).completed?.actor.actorId).toBe("local-demo-staff");
    expect(await scores()).toEqual(before);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM result_score_revisions").first("n")).toBe(0);
    const report = await getJson(base + "/reporting");
    expect(report.status).toBe(200);
    expect(await report.text()).not.toContain(flag.summary);
    const reopened = await review({ ...flag, summary: "Another faculty concern" });
    expect(reopened.items[0].state).toBe("open");
    expect(reopened.items[0].reasons).toEqual(["difficulty", "manual"]);
    expect(reopened.completed).toBeNull();
  });
  it("allows a clean review, links a correction only after confirmation and reopens on reversal", async () => {
    const { review, url, apply, undo, path } = await reviewExam();
    await review(disable);
    expect((await review(finish)).completed).toBeTruthy();
    expect((await review(flag)).items[0].reasons).toEqual(["manual"]);
    expect((await postJson(url + "/preview", addChoice)).status).toBe(200);
    expect((await review()).items[0].state).toBe("open");
    const { amendment } = await apply(addChoice);
    const changed = await review();
    expect(changed.items[0]).toMatchObject({
      state: "open",
      reasons: ["manual", "adjustment"],
      analysis: { original: { fullCredit: 1 }, current: { fullCredit: 2 } },
    });
    expect((await postJson(path, finish)).status).toBe(409);
    const recorded = await review({ ...keep, nextUse: "revise" });
    expect(recorded.items[0].history.at(-1)).toMatchObject({
      amendmentId: amendment.id,
      revisionCount: 4,
    });
    await review(finish);
    await undo(amendment.id);
    const reversed = await review();
    expect(reversed.completed).toBeNull();
    expect(reversed.items[0]).toMatchObject({
      state: "open",
      revisionCount: 8,
      activeCorrection: null,
      analysis: { original: { fullCredit: 1 }, current: { fullCredit: 1 } },
    });
    expect(reversed.items[0].history.at(-1)?.amendmentId).toBe(amendment.id);
  });
  it("preserves multilingual report text in HTML when a tagged PDF would lose characters", async () => {
    const { base, review } = await reviewExam();
    await review(disable);
    await review(finish);
    const path = base + "/performance-report";
    const response = await postJson(path, { summary: "医学 <button>example</button>" });
    expect(response.status, await response.clone().text()).toBe(200);
    const report = (await response.json<PerformanceWorkspace>()).editions[0].report;
    expect(report.pdfLimitation).toContain("Download HTML");
    expect((await getJson(path + "?pdf=" + report.id)).status).toBe(409);
    const html = await getJson(path + "?html=" + report.id);
    expect(html.headers.get("content-type")).toContain("text/html");
    const body = await html.text();
    expect(body).toContain("医学 &lt;button&gt;example&lt;/button&gt;");
    expect(body).toContain("PDF unavailable");
    expect(body).not.toContain("<button>");
  });
  it("freezes distribution text and original PDF bytes across exclusion, reversal and a new approval", async () => {
    const { base, review, apply, undo, scores } = await reviewExam();
    const path = base + "/performance-report";
    await review(disable);
    await review(flag);
    expect((await postJson(path, {})).status).toBe(409);
    const read = async () => (await getJson(path)).json<PerformanceWorkspace>();
    expect((await read()).draft.decisions[0].unresolved).toBe(true);
    const { amendment } = await apply(exclude);
    await review(keep);
    await review(finish);
    const before = await scores();
    const response = await postJson(path, {
      summary: "Committee copy",
      role: "forged",
      increased: 99,
      private: "secret",
    });
    expect(response.status, await response.clone().text()).toBe(200);
    const first = (await response.json<PerformanceWorkspace>()).editions[0];
    expect(first.report).toMatchObject({
      submissions: 4,
      original: { mean: 12.5, points: 2 },
      final: { mean: 0, points: 1 },
      decreased: 1,
      unchanged: 3,
      increased: 0,
      summary: "Committee copy",
    });
    expect(JSON.stringify(first)).not.toMatch(
      /Verified denominator|Private challenge|same label|forged|secret/,
    );
    expect(await scores()).toEqual(before);
    const pdf = path + "?pdf=" + first.report.id;
    const file = await getJson(pdf);
    expect(file.headers.get("content-type")).toBe("application/pdf");
    const bytes = await file.arrayBuffer();
    expect(bytes.byteLength).toBeGreaterThan(10000);
    expect((await getJson(path + "?pdf=unknown")).status).toBe(404);
    await undo(amendment.id);
    expect((await read()).editions[0].superseded).toBe(true);
    await review(keep);
    await review(finish);
    const { editions } = await (await postJson(path, {})).json<PerformanceWorkspace>();
    expect(editions[0].report).toMatchObject({
      edition: 2,
      unchanged: 4,
      final: { mean: 12.5, points: 2 },
    });
    expect(editions[1].report).toEqual(first.report);
    expect(
      Buffer.compare(Buffer.from(await (await getJson(pdf)).arrayBuffer()), Buffer.from(bytes)),
    ).toBe(0);
  });
  it("reports unchanged grades, incomplete pairs and the latest retake without falling back to an earlier score", async () => {
    const { base, db, review, attempts, submit } = await reviewExam();
    const path = base + "/performance-report";
    await review(disable);
    await review(finish);
    const approved = await (await postJson(path, {})).json<PerformanceWorkspace>();
    expect(approved.editions[0].report).toMatchObject({
      unchanged: 4,
      decisions: [],
      original: { mean: 12.5 },
      final: { mean: 12.5 },
    });
    const later = await submit(0, "B", 0);
    await db
      .prepare("UPDATE attempt_results SET submitted_at='2027-01-01',total_score=NULL WHERE id=?")
      .bind(later.resultId)
      .run();
    const { draft, editions } = await (await getJson(path)).json<PerformanceWorkspace>();
    expect(editions[0].superseded).toBe(true);
    expect(draft).toMatchObject({
      submissions: 4,
      missing: 1,
      retakes: 1,
      unchanged: 3,
      original: { mean: 0 },
      final: { mean: 0 },
    });
    expect(
      await db
        .prepare("SELECT total_score FROM attempt_results WHERE id=?")
        .bind(attempts[0].resultId)
        .first("total_score"),
    ).toBe(1);
  });
  it("counts the net percentage once per learner across two item changes", async () => {
    const { base, apply } = await reviewExam();
    await apply(replaceKey);
    await apply({ ...everyone, itemId: "item-2" });
    const { draft } = await (
      await getJson(base + "/performance-report")
    ).json<PerformanceWorkspace>();
    expect(draft).toMatchObject({
      submissions: 4,
      increased: 3,
      decreased: 0,
      unchanged: 1,
      original: { mean: 12.5 },
      final: { mean: 62.5 },
    });
  });
  it("rejects invalid settings and unknown questions without recording partial decisions", async () => {
    const { path, review } = await reviewExam();
    for (const body of [
      { ...keep, rationale: " " },
      { ...keep, nextUse: "publish" },
      { ...flag, summary: "" },
      { type: "criteria", criteria: { maxCorrectPercent: 101, belowCorrelation: 0 } },
      { type: "criteria", criteria: { maxCorrectPercent: 40, belowCorrelation: -2 } },
    ]) {
      expect((await postJson(path, body)).status).toBe(400);
    }
    expect((await postJson(path, { ...flag, itemId: "unknown" })).status).toBe(404);
    expect((await review()).history).toEqual([]);
  });
});

describe("cross-exam competency evidence", () => {
  const path = "/api/instructor/competency-evidence";
  const standard = {
    provider: "school",
    id: "DATA-04",
    label: "Interpret data",
    version: "2026",
    uri: null,
  };
  const filters = {
    operation: "compare",
    section: null,
    from: "2020-01-01",
    to: "2099-12-31",
    policy: "latest",
    competency: competencyKey(standard),
  };
  async function align(version: string, n: number, id = "DATA-04", edition = "2026") {
    await getTestEnv()
      .HARBOR_DB.prepare(`INSERT INTO assessment_item_standard_alignments(id,assessment_version_id,item_id,standard_id,standard_label,provider_id,metadata_json,created_at)
    VALUES(?,?,?,?,'Interpret data','school',?,datetime('now'))`)
      .bind(
        crypto.randomUUID(),
        version,
        "item-" + n,
        id,
        JSON.stringify({ standardVersion: edition }),
      )
      .run();
  }
  async function compare(body: object) {
    const res = await postJson(path, { ...filters, ...body });
    expect(res.status, await res.clone().text()).toBe(200);
    return res.json<EvidenceWorkspace>();
  }
  async function smallExam() {
    const exam = await examWithResponses();
    const { db, assignmentId } = exam;
    const version = await db
      .prepare("SELECT assessment_version_id FROM assignments WHERE id=?")
      .bind(assignmentId)
      .first<string>("assessment_version_id");
    await align(version!, 1);
    const body = { ...filters, assignmentIds: [assignmentId] };
    const policy = async (n: number) =>
      db
        .prepare("INSERT OR REPLACE INTO competency_reporting_policy VALUES(?,?)")
        .bind(SCORE_AMENDMENTS_TENANT_ID, n)
        .run();
    await policy(1);
    return { ...exam, body, policy, version: version! };
  }
  it("reconciles 152 submissions to individual item aggregates and the private-data-free committee packet", async () => {
    const db = getTestEnv().HARBOR_DB;
    const learners = await Promise.all(
      Array.from({ length: 80 }, (_, i) => createLearner("program-" + i, "Private learner " + i)),
    );
    const assignmentIds = ["block1", "block2", "block3", "old"];
    for (const [block, id] of assignmentIds.entries()) {
      const count = block + 2;
      const { published } = await createExam(learners, count, id);
      const version = published.assessmentVersionId;
      await db
        .prepare("UPDATE assignments SET title=? WHERE id=?")
        .bind("Block " + (block + 1), id)
        .run();
      if (block === 2) continue;
      if (block === 3) {
        await align(version, 1, "DATA-04", "2023");
        continue;
      }
      for (let n = 1; n <= count; n++) await align(version, n);
      await align(version, 1, "ANOTHER");
      for (const [i, learner] of learners.slice(0, block === 0 ? 80 : 72).entries()) {
        const attempt = {
          assignmentId: id,
          assessmentVersionId: version,
          learnerId: learner.id,
          displayName: learner.displayName,
        };
        const { attemptId } = await createAssignedAttempt(attempt);
        // Block 1 has 56 and 40 correct. Block 2 has 60, 54 and 48.
        const credits = (block === 0 ? [56, 40] : [60, 54, 48]).map((limit) => (i < limit ? 1 : 0));
        const { resultId } = await seedScoredResult({
          ...attempt,
          attemptId,
          responseSummary: "Protected answer",
          score: credits[0],
          maxScore: 1,
        });
        await db.batch([
          ...credits.slice(1).map((credit, j) =>
            db
              .prepare(`INSERT INTO attempt_result_items(id,attempt_result_id,item_position,item_id,item_title,answered,score,max_score,created_at)
        VALUES(?,?,?,?,'Secure stem',1,?,1,datetime('now'))`)
              .bind(crypto.randomUUID(), resultId, j + 1, "item-" + (j + 2), credit),
          ),
          db
            .prepare("UPDATE attempt_results SET total_score=?,max_score=? WHERE id=?")
            .bind(credits.filter(Boolean).length, count, resultId),
        ]);
      }
    }
    const body = { ...filters, assignmentIds };
    const { rows } = await compare(body);
    expect(rows.map((r) => r.status)).toEqual([
      "Scored",
      "Scored",
      "No aligned items",
      "Incompatible version",
    ]);
    expect(rows[0].counts).toEqual({
      learners: 80,
      observations: 160,
      earned: 96,
      possible: 160,
      missing: 0,
      excluded: 0,
    });
    expect(rows[1].counts).toEqual({
      learners: 72,
      observations: 216,
      earned: 162,
      possible: 216,
      missing: 0,
      excluded: 0,
    });
    expect(rows.map((r) => observed(r.counts))).toEqual([60, 75, null, null]);
    expect(comparison(rows)).toContain("+15 percentage points");
    expect(rows[2].unmapped).toBe(4);
    expect(rows[3].incompatible).toBe(1);
    const second = await compare({
      ...body,
      competency: competencyKey({ ...standard, id: "ANOTHER" }),
    });
    expect(second.rows[0].counts).toMatchObject({ earned: 56, possible: 80 });
    const zip = await JSZip.loadAsync(
      await (await postJson(path, { ...body, operation: "export" })).arrayBuffer(),
    );
    const csv = await zip.file("items.csv")!.async("string");
    expect(
      csv
        .split("\n")
        .slice(1)
        .map((row) => row.split(",").slice(2, 7).join("/")),
    ).toEqual([
      "1/80/80/56/80",
      "2/80/80/40/80",
      "1/72/72/60/72",
      "2/72/72/54/72",
      "3/72/72/48/72",
    ]);
    expect(await zip.file("assessments.csv")!.async("string")).toContain(",72,216,162,216,75,");
    expect(await zip.file("summary.html")!.async("string")).toContain("+15 percentage points");
    for (const file of Object.values(zip.files))
      expect(await file.async("string")).not.toMatch(
        /Private learner|Protected answer|Secure stem|Example item|George Washington|learner_id/,
      );
  }, 30000);

  it("uses first or latest submissions inside the window, including scored zero and missing evidence", async () => {
    const { db, attempts, submit, body } = await smallExam();
    await db.prepare("UPDATE attempt_results SET submitted_at='2026-01-10T00:00:00Z'").run();
    const retake = await submit(0, "B", 0);
    await db
      .prepare("UPDATE attempt_results SET submitted_at='2026-02-01T23:59:00Z' WHERE id=?")
      .bind(retake.resultId)
      .run();
    expect((await compare({ ...body, policy: "first" })).rows[0].counts).toMatchObject({
      learners: 4,
      earned: 1,
      possible: 4,
    });
    expect((await compare({ ...body, to: "2026-01-31" })).rows[0].counts?.earned).toBe(1);
    expect(observed((await compare(body)).rows[0].counts)).toBe(0);
    expect((await compare({ ...body, from: "2026-02-02" })).rows[0].status).toBe("No results");
    await db.prepare("UPDATE attempt_result_items SET score=NULL WHERE item_id='item-1'").run();
    expect((await compare(body)).rows[0]).toMatchObject({
      status: "Missing scores",
      counts: { missing: 4, possible: 0 },
    });
    const actor = await db
      .prepare("SELECT actor_id FROM attempt_entries WHERE id=?")
      .bind(attempts[0].attemptId)
      .first<string>("actor_id");
    await db
      .prepare(
        "INSERT INTO sections(id,tenant_id,source_kind,source_id,title,created_at,updated_at) VALUES('cohort',?,'local','A','Group A','now','now')",
      )
      .bind(SCORE_AMENDMENTS_TENANT_ID)
      .run();
    await db
      .prepare(
        "INSERT INTO assignment_section_targets(id,assignment_id,section_id,created_at) VALUES('target',?,'cohort','now')",
      )
      .bind(body.assignmentIds[0])
      .run();
    await db
      .prepare(
        "INSERT INTO section_memberships VALUES('member','cohort',?,'student','active','now','now')",
      )
      .bind(actor)
      .run();
    expect((await compare({ ...body, section: "cohort" })).rows[0].counts?.missing).toBe(1);
    expect((await postJson(path, { ...body, section: "unknown" })).status).toBe(403);
    expect((await postJson(path, { ...body, policy: "best" })).status).toBe(400);
  });
  it("ignores label-only mappings and never credits a mapped question that was not delivered", async () => {
    const { db, body, version } = await smallExam();
    await align(version, 2, "Interpret data");
    const catalog = await (
      await getJson(path)
    ).json<import("@harbor/attempt-protocol").EvidenceCatalog>();
    expect(catalog.assignments[0].competencies).toEqual([standard]);
    await db.prepare("DELETE FROM attempt_result_items WHERE item_id='item-1'").run();
    const { rows } = await compare(body);
    expect(rows[0]).toMatchObject({
      status: "No results",
      unmappedItems: [2],
      counts: { observations: 0, possible: 0 },
    });
    expect(observed(rows[0].counts)).toBeNull();
    expect(
      (
        await postJson(path, {
          ...body,
          operation: "action",
          action: "Revise",
          role: "Lead",
          followUp: "unknown",
        })
      ).status,
    ).toBe(403);
  });
  it("weights by available points, unlike assignment mastery, and suppresses sparse item cells", async () => {
    const { db, body, version, assignmentId, policy, attempts } = await smallExam();
    await align(version, 2);
    await db.prepare("UPDATE attempt_result_items SET max_score=3 WHERE item_id='item-2'").run();
    await db.prepare("UPDATE attempt_results SET max_score=4").run();
    const report = await (
      await getJson("/api/instructor/assignments/" + assignmentId + "/reporting")
    ).json<InstructorAssignmentReportingResponse>();
    expect(report.standardsMastery.rows[0].averagePercent).toBe(12.5);
    expect(observed((await compare(body)).rows[0].counts)).toBe(6.25);
    await db
      .prepare(
        "UPDATE attempt_result_items SET score=NULL WHERE item_id='item-2' AND attempt_result_id<>?",
      )
      .bind(attempts[0].resultId)
      .run();
    await policy(2);
    expect((await compare(body)).rows[0]).toMatchObject({
      status: "Suppressed",
      counts: null,
      items: [],
    });
  });
  it("keeps the archived ZIP across exclusions and reversals and applies a raised minimum to old downloads", async () => {
    const { db, body, assignmentId, apply, undo, scores, policy } = await smallExam();
    const base = "/api/instructor/assignments/" + assignmentId;
    await postJson(base + "/exam-review", {
      type: "criteria",
      criteria: { maxCorrectPercent: null, belowCorrelation: null },
    });
    await postJson(base + "/exam-review", { type: "finish" });
    expect(
      (await postJson(base + "/performance-report", { summary: "Private committee" })).status,
    ).toBe(200);
    const before = await scores();
    const action = {
      operation: "action",
      action: "Review workshop",
      role: "Block director",
      followUp: assignmentId,
    };
    expect((await compare({ ...body, ...action })).actions[0]).toMatchObject({
      action: action.action,
      role: action.role,
      followUp: assignmentId,
    });
    expect((await compare(body)).rows[0].report?.changed).toBe(false);
    const packet = await (await postJson(path, { ...body, operation: "export" })).arrayBuffer();
    expect(await scores()).toEqual(before);
    const packetId = (await compare(body)).packets[0].id;
    const program = crypto.randomUUID();
    await db.batch([
      db
        .prepare(
          "INSERT INTO sections(id,tenant_id,source_kind,source_id,title,created_at,updated_at) VALUES(?,?,'local',?,'Review group','now','now')",
        )
        .bind(program, SCORE_AMENDMENTS_TENANT_ID, program),
      db
        .prepare("INSERT INTO advising_courses VALUES(?,?,'2026-12-31')")
        .bind(program, assignmentId),
    ]);
    const catalog = async () =>
      (
        await (
          await postJson("/api/accreditation", { program, operation: "view" })
        ).json<{ sources: { id: string; kind: string; issue?: string }[] }>()
      ).sources;
    const evidence = await catalog();
    expect(evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "Report" }),
        expect.objectContaining({ kind: "Competency", id: packetId + "#" + assignmentId }),
      ]),
    );
    expect(JSON.stringify(evidence)).not.toContain("Private committee");

    const download = { ...body, operation: "download", packetId };
    const { amendment } = await apply(exclude);
    const removed = (await compare(body)).rows[0];
    expect(removed).toMatchObject({
      status: "Excluded",
      counts: { possible: 0, excluded: 4 },
      report: { changed: true },
    });
    expect(removed.items[0]).toMatchObject({ originalEarned: 1, originalPossible: 4 });
    expect(removed.items[0].revisions[0]).toMatchObject({
      id: amendment.id,
      action: exclude.action,
    });
    await undo(amendment.id);
    expect((await compare(body)).rows[0].counts).toMatchObject({ earned: 1, possible: 4 });
    expect(
      Buffer.compare(
        Buffer.from(await (await postJson(path, download)).arrayBuffer()),
        Buffer.from(packet),
      ),
    ).toBe(0);
    await policy(5);
    expect((await catalog()).find((s) => s.id === packetId + "#" + assignmentId)?.issue).toBe(
      "Suppressed",
    );
    const hidden = await compare({ ...body, minimum: 1 });
    expect(hidden.rows[0]).toMatchObject({
      status: "Suppressed",
      counts: null,
      report: null,
      items: [],
      first: null,
      last: null,
    });
    expect(hidden.packets).toEqual([]);
    expect((await postJson(path, download)).status).toBe(404);
    const zip = await JSZip.loadAsync(
      await (await postJson(path, { ...body, operation: "export" })).arrayBuffer(),
    );
    expect((await zip.file("items.csv")!.async("string")).split("\n")).toHaveLength(1);
    expect(JSON.parse(await zip.file("evidence.json")!.async("string")).rows).toEqual(hidden.rows);
    expect(await db.prepare("SELECT COUNT(*) n FROM competency_actions").first("n")).toBe(1);
  });
});

it("shares only the authorized completed administration, suppresses small groups and withdraws stale evidence", async () => {
  const db = getTestEnv().HARBOR_DB;
  const secret = (env as unknown as { QFLOW_HANDOFF_SECRET: string }).QFLOW_HANDOFF_SECRET;
  const reader = crypto.randomUUID(),
    tenant = crypto.randomUUID(),
    assessment = crypto.randomUUID(),
    publish = "qflow-" + crypto.randomUUID();
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare("INSERT INTO qflow_tenant_links VALUES(?,?,?,'active',?,NULL,?,?)")
      .bind(crypto.randomUUID(), tenant, SCORE_AMENDMENTS_TENANT_ID, now, now, now),
    db
      .prepare(
        "INSERT OR IGNORE INTO tenant_feature_entitlements (id,tenant_id,feature_key,status,effective_at,expires_at,granted_by,reason,created_at,updated_at) VALUES(?,?,'qflow_publish','active',?,NULL,'test','test',?,?)",
      )
      .bind(crypto.randomUUID(), SCORE_AMENDMENTS_TENANT_ID, now, now, now),
  ]);
  const bytes = await createFixturePackage(100, true);
  const packageUrl = "https://qflow.local/api/assessments/" + assessment + "/package";
  network.use(
    http.get(
      packageUrl,
      () => new Response(new Uint8Array(bytes), { headers: { "content-type": "application/zip" } }),
    ),
  );
  async function signed(path: string, data: object) {
    const body = JSON.stringify(data);
    return new Request("https://harbor.local/internal/qflow/" + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-harbor-qflow-signature": await signHmacSha256Hex(secret, body),
      },
      body,
    });
  }
  const request = await signed("publish", {
    publishId: publish,
    qflowTenantId: tenant,
    qflowAssessmentId: assessment,
    packageUrl,
    actorId: reader,
    issuedAt: now,
  });
  const publishedResponse = await qflowPublish({
    request,
    url: new URL(request.url),
    env: { ...getTestEnv(), QFLOW_HANDOFF_SECRET: secret, QFLOW_RUNNER_KEY: "runner-test-key" },
  });
  expect(publishedResponse.status).toBe(201);
  const payload = await publishedResponse.json<QflowPublishResponse>();
  const users = await Promise.all(
    Array.from({ length: 6 }, (_, n) => createLearner("faculty-test-" + n, "Private Learner " + n)),
  );
  const { assignmentId, published } = await createExam(
    users,
    100,
    "author-sharing",
    payload.version,
  );
  const path = "/api/instructor/assignments/" + assignmentId + "/exam-review";
  const read = async (fields: object = {}) =>
    workerExports.default.fetch(
      await signed("state", {
        scope: "review-evidence-v1",
        actorId: reader,
        qflowTenantId: tenant,
        assignment: assignmentId,
        publish,
        ...fields,
      }),
    );
  expect((await read()).status).toBe(404);
  const grant = async (grant: boolean) => postJson(path, { type: "share-author", reader, grant });
  expect((await grant(true)).status).toBe(200);
  expect(await (await read()).json()).toMatchObject({
    schema: "qflow.review-evidence.v1",
    snapshot: null,
  });
  expect((await read({ actorId: crypto.randomUUID() })).status).toBe(404);
  expect((await read({ qflowTenantId: crypto.randomUUID() })).status).toBe(404);
  expect((await read({ publish: "other" })).status).toBe(404);
  const inventory = await db
    .prepare(
      "SELECT logical_id id,href FROM delivery_artifacts WHERE artifact_type='item' AND assessment_version_id=? ORDER BY rowid",
    )
    .bind(published.assessmentVersionId)
    .all<{ id: string; href: string }>();
  expect(inventory.results.length).toBe(100);
  for (const [n, user] of users.entries()) {
    const a = await createAssignedAttempt({
      assignmentId,
      assessmentVersionId: published.assessmentVersionId,
      learnerId: user.id,
      displayName: user.displayName,
    });
    const { resultId } = await seedScoredResult({
      assignmentId,
      attemptId: a.attemptId,
      assessmentVersionId: published.assessmentVersionId,
      responseSummary: "Private response",
      score: 99 + 2 * (n % 2),
      maxScore: 101,
    });
    await db
      .prepare("DELETE FROM attempt_result_items WHERE attempt_result_id=?")
      .bind(resultId)
      .run();
    await db
      .prepare(`INSERT INTO attempt_result_items(id,attempt_result_id,item_position,item_id,item_identifier,item_title,answered,response_summary_text,response_variables_json,score,max_score,outcome_variables_json,created_at)
 SELECT ?||j.key,?,j.key,j.value,j.value,'Secret stem',1,'Private response',CASE WHEN j.key=37 THEN ? ELSE '[]' END,CASE WHEN j.key=37 THEN ?*2 ELSE 1 END,CASE WHEN j.key=37 THEN 2 ELSE 1 END,'[]',? FROM json_each(?) j`)
      .bind(
        resultId,
        resultId,
        JSON.stringify([{ identifier: "RESPONSE", value: n % 2 ? "A" : "B" }]),
        n % 2,
        now,
        JSON.stringify(inventory.results.map((x) => x.id)),
      )
      .run();
  }
  const key = (edition: string) => JSON.stringify(["medicine", "DATA-04", edition, null]);
  const program = {
    scope: "program-evidence-v1",
    competency: key("2027"),
    policy: "latest",
    from: "2000-01-01",
    to: "2099-12-31",
  };
  const verified = await (await read(program)).json<{ items: { keys: string[] }[] }>();
  expect(verified.items.flatMap((i) => i.keys).sort()).toEqual(
    [
      key("2026"),
      ...Array<string>(5).fill(key("2027")),
      JSON.stringify(["dental", "DATA-04", "2027", "urn:dx"]),
    ].sort(),
  );
  const correctionPath = "/api/instructor/assignments/" + assignmentId + "/score-amendments";
  const q38 = inventory.results[37];
  expect(verified).toMatchObject({ evidence: { counts: { possible: 36, observations: 30 } } });
  // The adjacent partial-credit item must remain ineligible for binary corrections.
  const unsupported = await postJson(correctionPath, {
    ...exclude,
    itemId: inventory.results[38].id,
  });
  expect(unsupported.status).toBe(409);
  expect(await unsupported.text()).toContain("Cannot verify binary choice scoring");
  const amended = await postJson(correctionPath, { ...exclude, itemId: q38.id });
  expect(amended.status, await amended.clone().text()).toBe(201);
  const { amendment } = await amended.json<CreateScoreAmendmentResponse>();
  const reduced = await (await read(program)).json();
  expect(reduced).toMatchObject({
    evidence: {
      counts: { possible: 24, observations: 24, excluded: 6 },
      items: expect.arrayContaining([
        expect.objectContaining({
          href: q38.href,
          possible: 0,
          excluded: 6,
          revisions: [expect.objectContaining({ id: amendment.id })],
        }),
      ]),
    },
  });
  expect(
    (
      await postJson(correctionPath + "/" + amendment.id + "/deactivate", {
        actor,
        reason: "Review completed",
      })
    ).status,
  ).toBe(200);
  expect(await (await read(program)).json()).toMatchObject({
    evidence: { counts: { possible: 36, observations: 30, excluded: 0 } },
  });
  expect(verified).toMatchObject({ evidence: { status: "Scored", counts: { learners: 6 } } });
  expect(JSON.stringify(verified)).not.toMatch(/Private|Secret stem|actorId|responseVariables/);
  expect(await (await read({ ...program, competency: key("2025") })).json()).toMatchObject({
    evidence: null,
  });
  const send = async (command: object) => {
    const res = await postJson(path, command);
    expect(res.status, await res.clone().text()).toBe(200);
  };
  await send({ type: "criteria", criteria: { maxCorrectPercent: null, belowCorrelation: null } });
  for (const [n, nextUse] of [
    [12, "retain"],
    [38, "revise"],
    [72, "reteach"],
    [90, "retire"],
  ] as const)
    await send({
      type: "decision",
      itemId: inventory.results[n - 1].id,
      nextUse,
      rationale: "Private rationale",
    });
  await send({ type: "finish" });
  const body = await (await read()).text();
  expect(body).not.toMatch(
    /Private|Secret stem|rationale|responseSummary|learnerId|actorId|responseVariables/,
  );
  const result = JSON.parse(body);
  expect(result.snapshot.items).toHaveLength(100);
  expect(result.snapshot.items.filter((x: { decision: string | null }) => x.decision)).toHaveLength(
    4,
  );
  expect(result.snapshot.items).toContainEqual(
    expect.objectContaining({
      decision: "revise",
      href: inventory.results[37].href,
      statistics: expect.objectContaining({
        original: expect.objectContaining({ scored: 6, fullCredit: 3 }),
      }),
    }),
  );
  await db
    .prepare("INSERT INTO competency_reporting_policy VALUES(?,7)")
    .bind(SCORE_AMENDMENTS_TENANT_ID)
    .run();
  const withheld = await (
    await read()
  ).json<{ snapshot: { attempts: number | null; items: { statistics: unknown }[] } }>();
  expect(await (await read(program)).json()).toMatchObject({
    evidence: { status: "Suppressed", counts: null, items: [] },
  });
  expect(withheld.snapshot.attempts).toBeNull();
  expect(withheld.snapshot.items.every((i) => i.statistics === null)).toBe(true);
  await send({ type: "flag", itemId: inventory.results[0].id, summary: "New issue" });
  expect(await (await read()).json()).toMatchObject({ snapshot: null });
  await grant(false);
  expect((await read(program)).status).toBe(404);
  expect((await read()).status).toBe(404);
}, 60000);
it("team readiness preserves 24 private records, six shared submissions and amended release history", async () => {
  const db = getTestEnv().HARBOR_DB,
    bucket = getTestEnv().CONTENT_BUCKET;
  const res = await workerExports.default.fetch(
    new Request("https://harbor.local/internal/publish?assessmentSlug=teams", {
      method: "POST",
      headers: {
        "content-type": "application/zip",
        "x-harbor-package-name": "teams.zip",
        "x-harbor-tenant-id": SCORE_AMENDMENTS_TENANT_ID,
      },
      body: await teamPackage(),
    }),
  );
  expect(res.status, await res.clone().text()).toBe(201);
  const published = await res.json<{ assessmentId: string; assessmentVersionId: string }>();
  const { assessmentVersionId } = published;
  const learners: { id: string; displayName: string; cookie: string }[] = [];
  for (let n = 0; n < 24; n++) {
    const input = {
      db,
      tenantId: SCORE_AMENDMENTS_TENANT_ID,
      providerKind: "institutional-sso" as const,
      issuer: "https://institution.harbor.local",
      subject: "team" + n,
      displayName: "Student " + n,
      email: "team" + n + "@example.edu",
    };
    const learner = await ensureLearnerIdentity(input);
    const session = await createHarborSession({ ...input, learner });
    learners.push({
      ...learner,
      cookie: await buildSessionCookieHeader(
        session.id,
        env.BOOTSTRAP_SIGNING_SECRET,
        session.expiresAt,
      ),
    });
  }
  const { assignmentId } = await createExam(learners, 10, "assign_teams_exam", published);
  const path = "/api/instructor/assignments/" + assignmentId;
  async function staff(body?: object, status = 200) {
    const r = body ? await postJson(path + "/teams", body) : await getJson(path + "/teams");
    expect(r.status, await r.clone().text()).toBe(status);
    return r.json<TeamDashboard>();
  }
  const members = learners.map((l, n) => ({
    learner: l.id,
    team: "Team " + (1 + Math.floor(n / 4)),
    participation: "present",
    reason: "",
    recorder: n % 4 === 0,
  }));
  await staff({ action: "roster", members: [members[1], ...members.slice(1)] }, 409);
  await staff({ action: "roster", members });
  await staff({ action: "open" }, 409);
  const manifestKey = await db
    .prepare("SELECT manifest_object_key FROM assessment_versions WHERE id=?")
    .bind(assessmentVersionId)
    .first<string>("manifest_object_key");
  const manifest = await (await bucket.get(manifestKey!))!.json<DeliveryManifest>();
  const ids = manifest.itemOrder;
  expect(ids).toHaveLength(10);
  for (const resource of Object.values(manifest.items))
    expect(await (await bucket.get(resource.deliveryObjectKey!))!.text()).not.toMatch(
      /qflow-teams|qti-correct-response/,
    );
  const attempts: string[] = [];
  const now = new Date().toISOString();
  for (const [n, user] of learners.entries()) {
    const { attemptId } = await createAssignedAttempt({
      assignmentId,
      assessmentVersionId,
      learnerId: user.id,
      displayName: user.displayName,
    });
    attempts.push(attemptId);
    if (n === 23) {
      await db
        .prepare(
          "INSERT INTO assignment_learner_overrides(id,assignment_id,learner_id,policy_overrides_json,created_by_role,created_by_id,updated_by_role,updated_by_id,created_at,updated_at) VALUES(?,?,?,?,'instructor','lead','instructor','lead',?,?)",
        )
        .bind(
          crypto.randomUUID(),
          assignmentId,
          user.id,
          JSON.stringify({ additionalTimeSeconds: 900 }),
          now,
          now,
        )
        .run();
      expect((await staff()).members.find((m) => m.learner === user.id)).toMatchObject({
        state: "In progress",
        adjustments: "+15 min",
      });
      await staff({ action: "open" }, 409);
    }
    const scored = await scoreSubmissionWithAuthoritativeQti({
      bucket,
      manifest,
      scoredAt: now,
      materialization: {
        itemOrder: ids,
        testState: null,
        partStates: {},
        sectionStates: {},
        items: Object.fromEntries(
          ids.map((id, i) => [
            id,
            {
              itemId: id,
              itemIdentifier: id,
              itemTitle: id,
              capturedAt: now,
              responseVariables: [{ identifier: "RESPONSE", value: i < (n ? 9 : 7) ? "a" : "b" }],
              outcomeVariables: [],
              validationMessages: [],
            },
          ]),
        ),
      },
    });
    const credit = (id: string) =>
      Number(scored.items[id].outcomeVariables.find((v) => v.identifier === "SCORE")?.value);
    const total = ids.reduce((sum, id) => sum + credit(id), 0);
    expect(total).toBe(n ? 9 : 7);
    const { resultId } = await seedScoredResult({
      assignmentId,
      assessmentVersionId,
      attemptId,
      responseSummary: "",
      score: total,
      maxScore: 10,
    });
    await db.batch([
      db.prepare("DELETE FROM attempt_result_items WHERE attempt_result_id=?").bind(resultId),
      ...ids.map((id, i) =>
        db
          .prepare(
            "INSERT INTO attempt_result_items(id,attempt_result_id,item_position,item_id,item_identifier,item_title,answered,response_variables_json,score,max_score,outcome_variables_json,created_at) VALUES(?,?,?,?,?,'Question',1,?,?,1,'[]',?)",
          )
          .bind(
            resultId + i,
            resultId,
            i,
            id,
            id,
            JSON.stringify(scored.items[id].responseVariables),
            credit(id),
            now,
          ),
      ),
    ]);
  }
  const request = (n: number, body?: object, route = "teams", as = n) =>
    workerExports.default.fetch(
      new Request("https://harbor.local/api/attempts/" + attempts[n] + "/" + route, {
        headers: { cookie: learners[as].cookie, "content-type": "application/json" },
        method: body ? "POST" : "GET",
        body: body ? JSON.stringify({ ...body, confirmed: true }) : undefined,
      }),
    );
  async function student(n: number, body?: object, status = 200) {
    const r = await request(n, body);
    expect(r.status, await r.clone().text()).toBe(status);
    return r.json<TeamView>();
  }
  expect(await student(0)).toBeNull();
  expect((await request(0, undefined, "teams", 1)).status).toBe(403);
  expect(
    (await (await request(0, undefined, "history")).json<AssignmentHistoryResponse>()).attempts[0],
  ).toMatchObject({ totalScore: null, items: [] });
  expect(await (await request(0, undefined, "feedback?review=1")).json()).toMatchObject({
    status: "withheld",
    items: [],
  });
  await staff({ action: "open" });
  const answer = (n: number, i: number, choice: string, status = 200) =>
    student(n, { action: "try", choice, item: ids[i] }, status);
  await answer(1, 0, "a", 409);
  const linkedScore = async () =>
    returnScore((await releasedGrades(db, assignmentId, assessmentVersionId))?.get(learners[0].id));
  expect((await linkedScore()).score).toBeNull();
  await expect(
    createAssignedAttempt({
      assignmentId,
      assessmentVersionId,
      learnerId: learners[0].id,
      displayName: learners[0].displayName,
    }),
  ).rejects.toThrow(/closed/);
  const first = await answer(0, 0, "a");
  expect(first.questions[0].closed).toBe(true);
  expect(JSON.stringify(first)).not.toMatch(/"key"|"earned"|Student 1|privateScore|solution/);
  expect((await student(1)).questions[0].tries).toEqual(["a"]);
  expect((await student(4)).questions[0].tries).toEqual([]);
  await staff({ action: "transfer", learner: learners[1].id, reason: "Recorder moved seats" });
  await answer(0, 1, "a", 409);
  await staff({ action: "release" }, 409);
  for (const n of [1, 4, 8, 12, 16, 20]) {
    for (let i = n === 1 ? 1 : 0; i < 8; i++) await answer(n, i, "a");
    expect((await answer(n, 8, "b")).questions[8].next).toBe(2);
    await answer(n, 8, "a");
    if (n !== 20) {
      await answer(n, 9, "b");
      await answer(n, 9, "c");
      await answer(n, 9, n === 16 ? "a" : "d");
      await answer(n, 9, "a", 409);
    }
    await student(n, { action: "submit" });
  }
  const release = await staff({ action: "release" });
  expect(release.report.teams.map((g) => g.points)).toEqual([34, 34, 34, 34, 35, 34]);
  expect(release.report.grades).toHaveLength(24);
  expect(release.report.questions[8]).toMatchObject({
    first: 0,
    solved: 6,
    improved: 1,
    disagreements: 6,
  });
  expect(await linkedScore()).toEqual({ score: 76, maximum: 100 });
  expect((await student(0)).grade).toMatchObject({
    privateScore: 7,
    shared: 34,
    sharedMax: 40,
    combined: 76,
  });
  expect((await student(1)).grade?.combined).toBe(88);
  const projected = await postJson(path + "/score-amendments/preview", {
    ...replaceKey,
    itemId: ids[0],
    responseMatchText: "b",
  });
  expect(await projected.json()).toMatchObject({
    teamImpact: { teams: expect.arrayContaining([{ team: "Team 1", before: 34, after: 30 }]) },
  });
  const amend = await postJson(path + "/score-amendments", {
    ...replaceKey,
    itemId: ids[0],
    responseMatchText: "b",
  });
  expect(amend.status, await amend.clone().text()).toBe(201);
  const preview = await staff();
  expect((await linkedScore()).score).toBe(76);
  const privateHistory = async () =>
    (await (await request(0, undefined, "history")).json<AssignmentHistoryResponse>()).attempts[0];
  expect(await privateHistory()).toMatchObject({ totalScore: null, items: [] });
  expect(preview.report.conflicts).toHaveLength(6);
  expect(preview.report.grades.find((r) => r.learner === learners[0].id)?.privateScore).toBe(6);
  await staff({ action: "release", reason: "New key" }, 409);
  const revised = await staff({
    action: "release",
    reason: "Faculty reviewed the stopped tries",
    acceptReplay: true,
  });
  expect((await privateHistory()).totalScore).toBe(6);
  expect(revised.releases[0]).toEqual(release.releases[0]);
  expect(revised.releases[1].report.teams[0].tries).toEqual(release.report.teams[0].tries);
  expect((await student(0)).grade?.combined).toBe(66);
  expect((await linkedScore()).score).toBe(66);
  expect((await request(0, undefined, "history", 1)).status).toBe(403);
  expect((await request(0, undefined, "feedback?review=1", 1)).status).toBe(403);
  const small = await createExam(learners.slice(0, 3), 10, "assign_team_absence", published);
  const smallPath = "/api/instructor/assignments/" + small.assignmentId + "/teams";
  const privateAttempt = await createAssignedAttempt({
    assignmentId: small.assignmentId,
    assessmentVersionId,
    learnerId: learners[0].id,
    displayName: learners[0].displayName,
  });
  const result = await seedScoredResult({
    attemptId: privateAttempt.attemptId,
    assignmentId: small.assignmentId,
    assessmentVersionId,
    responseSummary: "a",
    score: 7,
    maxScore: 10,
  });
  await db
    .prepare("DELETE FROM attempt_result_items WHERE attempt_result_id=?")
    .bind(result.resultId)
    .run();
  await db
    .prepare(`INSERT INTO attempt_result_items(id,attempt_result_id,item_position,item_id,item_identifier,item_title,answered,response_variables_json,score,max_score,outcome_variables_json,created_at)
 SELECT ?1||i.id,?1,i.item_position,i.item_id,i.item_identifier,i.item_title,i.answered,i.response_variables_json,coalesce(i.base_score,i.score),coalesce(i.base_max_score,i.max_score),i.outcome_variables_json,i.created_at
 FROM attempt_result_items i JOIN attempt_results r ON r.id=i.attempt_result_id WHERE r.attempt_id=?2`)
    .bind(result.resultId, attempts[0])
    .run();
  const smallRoster = members
    .slice(0, 3)
    .map((m, i) => (i ? { ...m, participation: "absent", reason: "Off campus" } : m));
  expect((await postJson(smallPath, { action: "roster", members: smallRoster })).status).toBe(200);
  const opened = await postJson(smallPath, { action: "open" });
  expect(opened.status, await opened.clone().text()).toBe(200);
  const pending = await opened.json<TeamDashboard>();
  expect(
    pending.report.grades.filter((g) => g.status === "Pending" && g.privateScore === null),
  ).toHaveLength(2);
  for (const [index, decision] of ["excused", "makeup"].entries()) {
    const resolve = await postJson(smallPath, {
      action: "eligibility",
      decision,
      learner: learners[index + 1].id,
      reason: "Approved leave",
    });
    const resolved = await resolve.json<TeamDashboard>();
    expect(resolved.report.grades.find((g) => g.learner === learners[index + 1].id)).toMatchObject({
      status: index ? "Makeup" : "Excused",
      combined: null,
      shared: null,
    });
  }
}, 90000);
