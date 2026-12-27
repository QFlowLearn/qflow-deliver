import { reportProcessingHealth } from "./observability/result-health";
import { AttemptDurableObject } from "./attempts/attempt-durable-object";
import { createApp } from "./app";
import type { Env } from "./env";
import { createOneRosterPreview } from "./provisioning/oneroster-rest-preview";
import { runDueLtiNrpsSyncSchedules } from "./lti/nrps-sync";
import {
  consumeSubmitFinalizationBatch,
  SUBMIT_FINALIZATION_QUEUE_NAME,
  runPendingSubmitFinalizationRequeues,
} from "./queues/submit-finalization";
import { consumeResultExportBatch, RESULT_EXPORT_QUEUE_NAME } from "./queues/result-export";
import { ResultRemediationWorkflow } from "./workflows/result-remediation";

export type { Env } from "./env";
export { PHASE_ONE_BOUNDARY } from "./phase-boundary";

const app = createApp({
  oneRosterPreview: createOneRosterPreview({ fetcher: fetch }),
});

export default {
  fetch: app.fetch,
  async queue(this: void, batch: MessageBatch<unknown>, env: Env): Promise<void> {
    if (batch.queue === RESULT_EXPORT_QUEUE_NAME) {
      await consumeResultExportBatch(batch, env);
      return;
    }

    if (batch.queue !== SUBMIT_FINALIZATION_QUEUE_NAME) throw new Error("Unknown result queue");
    await consumeSubmitFinalizationBatch(batch, env);
  },
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const now = new Date(controller.scheduledTime).toISOString();
    ctx.waitUntil(
      import("./reports/research-service").then(({ deliverResearch }) =>
        deliverResearch(env.HARBOR_DB, now),
      ),
    );
    ctx.waitUntil(reportProcessingHealth(env.HARBOR_DB, controller.scheduledTime));
    ctx.waitUntil(
      runPendingSubmitFinalizationRequeues({
        env,
      }),
    );
    ctx.waitUntil(
      runDueLtiNrpsSyncSchedules({
        env,
        now,
      }),
    );
  },
};

export { AttemptDurableObject, ResultRemediationWorkflow };
