import { gradebook, gradeSchema, records, reconcileDrill, restoreFixture } from "./qualification";
import type { Case, Fact, Sample } from "../../../tools/load/ledger";
import { createMessageBatch } from "cloudflare:test";
import {
  buildSubmitFinalizationEnvelope,
  consumeSubmitFinalizationBatch,
  SUBMIT_FINALIZATION_QUEUE_NAME,
} from "../src/queues/submit-finalization";
import type { CommitAttemptEventReceipt } from "@harbor/attempt-protocol";
import scoredQuestion from "../../../tests/fixtures/qti/presidents-sampler-demo/items/item-1.xml?raw";
import { type BootstrapPayload, type BootstrapEnvelope } from "@harbor/attempt-protocol";
import JSZip from "jszip";
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import stimulusSvg from "../../../tests/fixtures/qti/basic-assessment/assets/stimulus.svg?raw";
import {
  runtimeEnv,
  request,
  identity,
  grant,
  setup,
  monitor,
  event,
  answers,
} from "./assigned-fixture";

it("isolated assigned qualification", async () => {
  const { DRILL_SIZE, DRILL_RESTORE, DRILL_CONTENT } = env as typeof env & {
    DRILL_SIZE: string;
    DRILL_RESTORE: D1Database;
    DRILL_CONTENT: R2Bucket;
  };
  const size = Number(DRILL_SIZE);
  if (![2, 4, 8].includes(size)) throw Error("Unapproved local cohort");
  const samples: Sample[] = [],
    plan: Case[] = [],
    sink: Fact[] = [],
    checkpoints: unknown[] = [];
  const db = env.HARBOR_DB;
  await applyD1Migrations(db, env.TEST_MIGRATIONS);
  async function measure<T>(phase: string, fn: () => Promise<T>) {
    const start = Date.now();
    let ok = false;
    try {
      const r = await fn();
      ok = true;
      return r;
    } finally {
      samples.push({ phase, start, end: Date.now(), ok });
    }
  }
  async function checked(res: Response) {
    if (!res.ok) throw Error(res.status + " " + (await res.text()));
    return res;
  }
  const xml = scoredQuestion.replace(
    "<qti-item-body>",
    '<qti-item-body><img src="../assets/stimulus.svg" alt="Figure"/>',
  );
  async function course(tenant: string, n: number) {
    const roster = await Promise.all(Array.from({ length: n }, () => identity(tenant)));
    const exam = await setup(
      roster.map((s) => s.learner.id),
      xml,
      tenant,
    );
    return roster.map(({ cookie, learner }, index) => ({
      tenant,
      exam,
      cookie,
      learner: learner.id,
      index,
    }));
  }
  let inventory = {};
  try {
    const group = await course("tenant_auth", size),
      [other] = await course("ordinary", 1);
    const { exam, learner } = group[0];
    const staff = async (path: string, body: object, method = "POST") =>
      checked(await request(exam.path + path, { cookie: exam.manager.cookie, method, body }));
    await staff(
      "/learners/" + learner + "/override",
      {
        policyOverrides: { additionalTimeSeconds: 120 },
        accommodations: { rendererPnp: {}, sessionControl: {} },
      },
      "PUT",
    );
    expect([403, 404]).toContain(
      (await request(exam.path + "/supervision", { cookie: other.exam.manager.cookie })).status,
    );
    async function start({ tenant, exam, cookie, learner, index }: typeof other) {
      const prefix = tenant === "ordinary" ? "ordinary." : "";
      const assignment = exam.assignmentId;
      await measure(prefix + "readiness", async () =>
        checked(
          await request("/api/student/assignments/" + assignment + "/readiness", {
            cookie,
            method: "POST",
            body: { action: "inspect", device: crypto.randomUUID() },
          }),
        ),
      );
      const boot = await measure(prefix + "firstQuestion", async () => {
        const launch = await measure(prefix + "admission", async () =>
          (await checked(await exam.launch(cookie))).json<BootstrapEnvelope>(),
        );
        const attempt = await measure(prefix + "bootstrap", async () =>
          (
            await checked(
              await request("/api/bootstrap", {
                method: "POST",
                cookie,
                body: {
                  bootstrapToken: launch.bootstrapToken,
                  clientSessionId: "monitor-client",
                },
              }),
            )
          ).json<BootstrapPayload>(),
        );
        const query = "?attemptId=" + attempt.attemptId;
        await checked(await request("/api/content/manifest" + query, { cookie }));
        const key = await db
          .prepare("SELECT manifest_object_key FROM attempt_entries WHERE id=?")
          .bind(attempt.attemptId)
          .first<string>("manifest_object_key");
        const manifest = await (await env.CONTENT_BUCKET.get(key!))!.json<{
          assets: Record<string, { id: string }>;
        }>();
        const item = await checked(await request("/api/content/items/item-1" + query, { cookie }));
        expect(await item.text()).toContain("George Washington");
        await measure(prefix + "media", async () => {
          const asset = Object.values(manifest.assets)[0];
          const image = await checked(
            await request("/api/content/assets/" + asset.id + query, { cookie }),
          );
          expect(await image.text()).toContain("svg");
        });
        return attempt;
      });
      if (learner === group[0].learner) expect(boot.policy?.timing.additionalTimeSeconds).toBe(120);
      const attempt = boot.attemptId;
      const row: Case = {
        tenant,
        learner,
        assignment,
        attempt,
        saves: [],
        scores: [index % 2 ? 0 : 1],
        state: "offline",
      };
      plan.push(row);
      async function commit(seq: number, type: string, payload: unknown) {
        const receipt = await (
          await checked(await event(boot, seq, type, payload))
        ).json<CommitAttemptEventReceipt>();
        expect(receipt.outcome).toBe("accepted");
        return receipt;
      }
      async function save(sequence: number, value: string) {
        const r = await measure(prefix + "save", () =>
          commit(sequence, "response.changed", {
            responseKey: "RESPONSE",
            responseState: {
              itemState: { responseVariables: [{ identifier: "RESPONSE", value }] },
            },
          }),
        );
        row.saves.push({ sequence, item: "item-1", receipt: r.receiptId, value });
      }
      await save(1, "C");
      await measure(prefix + "navigate", () =>
        commit(2, "navigation.requested", { targetItemRef: boot.session.currentItemRef }),
      );
      const final = index % 2 ? "B" : "A";
      return async () => {
        await save(3, final);
        const payload = answers(boot);
        payload.submissionMaterialization.items["item-1"].responseVariables[0].value = final;
        const receipt = await measure(prefix + "receipt", () =>
          commit(4, "submit.requested", payload),
        );
        row.receipt = receipt.receiptId;
        row.state = "queued";
        return () =>
          measure(prefix + "finalization", async () => {
            const body = buildSubmitFinalizationEnvelope({
              receipt,
              eventType: "submit.requested",
            });
            await consumeSubmitFinalizationBatch(
              createMessageBatch(SUBMIT_FINALIZATION_QUEUE_NAME, [
                { id: receipt.receiptId, timestamp: new Date(), attempts: 1, body },
              ]),
              runtimeEnv,
            );
            row.state = "held";
          });
      };
    }
    // Keep a late starter alongside the simultaneous admissions.
    const [room, ordinary] = await Promise.all([
      Promise.all(group.slice(0, -1).map(start)),
      start(other),
    ]);
    const late = await start(group.at(-1)!);
    await measure("bindingRollback", async () => {
      const path =
        "/api/content/items/item-1?attemptId=" + plan.find((r) => r.learner === learner)!.attempt;
      const cookie = group[0].cookie;
      const candidate = await request(path, {
        cookie,
        runtime: { ...runtimeEnv, CONTENT_BUCKET: DRILL_CONTENT },
      });
      expect(candidate.ok).toBe(false);
      const previous = await checked(await request(path, { cookie }));
      expect(await previous.text()).toContain("George Washington");
      await reconcileDrill(db, plan, sink);
    });
    const refresh = () => measure("supervision", () => monitor(exam).status());
    await refresh();
    await measure("help", async () =>
      checked(
        await request("/api/student/support", {
          cookie: group[0].cookie,
          method: "POST",
          body: {
            assignment: exam.assignmentId,
            send: true,
            symptom: "Connection lost",
            urgency: "Timed interruption",
          },
        }),
      ),
    );

    const workers = await Promise.all([...room, ordinary].map((submit) => submit()));
    const check = async () => checkpoints.push(await reconcileDrill(db, plan, sink));
    await check();
    await refresh();
    workers.push(await measure("reconnect", late));
    await check();
    await measure("drain", async () => {
      for (const consume of workers) await consume();
    });
    await check();
    await measure("localGradeReturn", async () => {
      await db.exec(gradeSchema);
      for (const fact of await records(db))
        if (fact.kind === "result") {
          const { manual, score, ...key } = fact;
          if (manual || score === null) throw Error("Unexpected manual result");
          await db
            .prepare("INSERT INTO drill_grade_sink VALUES (?)")
            .bind(JSON.stringify({ ...key, kind: "grade", revision: 0, effective: true, score }))
            .run();
        }
    });
    sink.push(...(await gradebook(db)));
    for (const row of plan) row.state = "returned";
    await check();
    await grant(exam.manager.learner.id, "tenant-administrator");
    await staff("/exam-review", {
      type: "criteria",
      criteria: { maxCorrectPercent: null, belowCorrelation: null },
    });
    await staff("/exam-review", { type: "finish" });
    await staff("/performance-report", { summary: "Local qualification" });
    const report = await db
      .prepare("SELECT id,pdf FROM performance_reports")
      .first<{ id: string; pdf: number[] }>();
    expect(report!.pdf.length).toBeGreaterThan(10000);
    await measure("restore", async () => {
      await applyD1Migrations(DRILL_RESTORE, env.TEST_MIGRATIONS);
      inventory = await restoreFixture(db, env.CONTENT_BUCKET, DRILL_RESTORE, DRILL_CONTENT);
      const copy = await DRILL_RESTORE.prepare("SELECT pdf FROM performance_reports WHERE id=?")
        .bind(report!.id)
        .first<number[]>("pdf");
      if ("DRILL_PDF" in env && env.DRILL_PDF === "yes") {
        const parts = [];
        for (let i = 0; i < copy!.length; i += 8192)
          parts.push(String.fromCharCode(...copy!.slice(i, i + 8192)));
        console.log("RESTORED_EDITION " + btoa(parts.join("")));
      }
      const digest = async (data: number[]) =>
        new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(data)));
      expect(await digest(copy!)).toEqual(await digest(report!.pdf));
      expect(new TextDecoder().decode(new Uint8Array(copy!.slice(0, 5)))).toBe("%PDF-");
      const content = await DRILL_RESTORE.prepare(
        "SELECT package_object_key FROM assessment_versions WHERE id=?",
      )
        .bind(exam.assessmentVersionId)
        .first<string>("package_object_key");
      const zip = await JSZip.loadAsync(await (await DRILL_CONTENT.get(content!))!.arrayBuffer());
      expect(await zip.file("items/item-1.xml")!.async("string")).toBe(xml);
      expect(await zip.file("assets/stimulus.svg")!.async("string")).toBe(stimulusSvg);
      await reconcileDrill(DRILL_RESTORE, plan, await gradebook(DRILL_RESTORE));
    });
  } finally {
    console.log("DRILL_RECORD " + JSON.stringify({ size, samples, checkpoints, inventory }));
  }
}, 30000);
