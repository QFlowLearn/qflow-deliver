import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { summarize } from "./ledger.ts";

const [target, mode, ...extras] = process.argv.slice(2);
if (
  target !== "local" ||
  !["smoke", "steps", "stop"].includes(mode) ||
  extras.length ||
  process.env.BASE_URL ||
  process.env.STAGING_URL
) {
  throw Error(
    "Only local smoke, local steps or local stop are allowed. Unset BASE_URL and STAGING_URL.",
  );
}
const dir = ".local/drills/" + crypto.randomUUID();
mkdirSync(dir, { recursive: true, mode: 0o700 });
const save = (name, data) =>
  writeFileSync(dir + "/" + name + ".json", JSON.stringify(data, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const plan = {
  date: new Date().toISOString(),
  commit: git("rev-parse", "HEAD"),
  dirty: !!git("status", "--porcelain"),
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  environment: "Miniflare / local only",
  region: "single host",
  mode,
  seed: "presidents-1 alternating A/B",
  identity: "institutional session fixture",
  itemMix: "one scored choice, one SVG",
  seconds: 1800,
  grace: 300,
  extra: 120,
  cohorts: mode === "smoke" ? [2] : [2, 4, 8],
  ordinary: 1,
  externalBudget: 0,
  limits: {
    timeoutMs: 5000,
    ordinaryFirstMs: 2000,
    restoreMs: 5000,
    acknowledgedLoss: 0,
    failures: 0,
    stageMs: 60000,
    contentBytes: mode === "stop" ? 1 : 1048576,
  },
  exclusions: [
    "edge capacity",
    "browser paint",
    "live identity provider",
    "external grade delivery",
    "full offline movement",
    "live deployment rollback",
    "active Durable Objects",
  ],
  owner: "Deliver release operator",
};
save("plan", plan);
console.log(dir);
// Gate escalation on the large ledger examples and the production AGS publisher
// against its isolated test platform. Neither contributes latency samples.
const preflight = spawnSync(
  "pnpm",
  [
    "vitest",
    "run",
    "workers/runtime/test/qualification.spec.ts",
    "workers/runtime/test/lti-outcomes.spec.ts",
  ],
  { encoding: "utf8", timeout: plan.limits.stageMs },
);
save("preflight", {
  passed: preflight.status === 0,
  limit: preflight.status === 0 ? null : "ledger or LTI outcomes",
});
if (preflight.status !== 0) {
  writeFileSync(dir + "/private.log", preflight.stdout + "\n" + preflight.stderr, { mode: 0o600 });
  throw Error("Stopped before admission. See private preflight log.");
}
for (const size of plan.cohorts) {
  const begin = Date.now();
  const run = spawnSync(
    "pnpm",
    [
      "vitest",
      "run",
      "workers/runtime/test/assigned-drill.spec.ts",
      "-t",
      "isolated assigned qualification",
      "--reporter=verbose",
    ],
    {
      encoding: "utf8",
      timeout: plan.limits.stageMs,
      env: {
        ...process.env,
        NO_COLOR: "1",
        QFLOW_DRILL_PDF: "yes",
        QFLOW_DRILL_SIZE: String(size),
      },
    },
  );
  const elapsed = Date.now() - begin;
  const raw = run.stdout + "\n" + run.stderr;
  const record = raw.match(/DRILL_RECORD (\{.*\})/)?.[1];
  const { samples = [], checkpoints = [], inventory = {} } = record ? JSON.parse(record) : {};
  const metrics = summarize(samples, plan.limits.timeoutMs);
  const failed = metrics.find(
    (row) =>
      row.failures ||
      (row.phase === "ordinary.firstQuestion" && row.p99 > plan.limits.ordinaryFirstMs) ||
      (row.phase === "restore" && row.p99 > plan.limits.restoreMs),
  );
  let reportPages = 0;
  const pdf = raw.match(/RESTORED_EDITION ([a-zA-Z0-9+/=]+)/)?.[1];
  if (pdf)
    try {
      const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const task = getDocument({ data: new Uint8Array(Buffer.from(pdf, "base64")) });
      const doc = await task.promise;
      const page = await doc.getPage(1);
      if ((await page.getTextContent()).items.length) reportPages = doc.numPages;
      await task.destroy();
    } catch (error) {
      console.error(String(error));
    }
  const limit =
    run.error?.code === "ETIMEDOUT"
      ? "stage time"
      : (failed?.phase ??
        (run.status !== 0 ||
        !record ||
        checkpoints.at(-1)?.effective !== size + 1 ||
        !inventory.bytes ||
        !reportPages
          ? "fixture or reconciliation"
          : inventory.bytes > plan.limits.contentBytes
            ? "checkpoint storage"
            : null));
  save("stage-" + size, { size, elapsed, limit, reportPages, metrics, checkpoints, inventory });
  console.log(size, limit ?? "passed");
  if (limit) {
    writeFileSync(dir + "/private.log", raw, { mode: 0o600 });
    process.exitCode = 1;
    break;
  }
}
