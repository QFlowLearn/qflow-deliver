// Keep the roster independent of exports. An absent export must never shrink the denominator.
export interface Case {
  tenant: string;
  assignment: string;
  learner: string;
  attempt: string;
  state: "withdrawn" | "offline" | "queued" | "manual" | "held" | "returned";
  saves: { sequence: number; item: string; value: string; receipt: string }[];
  receipt?: string;
  scores: number[]; // original followed by approved revisions
}
type Key = Pick<Case, "tenant" | "assignment" | "learner" | "attempt">;
export type Fact = Key &
  (
    | { kind: "save"; sequence: number; item: string; value: string; receipt: string }
    | { kind: "submission"; receipt: string }
    | { kind: "pending"; receipt: string }
    | { kind: "result"; receipt: string; score: number | null; manual: boolean }
    | { kind: "grade"; receipt: string; revision: number; score: number; effective: boolean }
  );
function index(rows: Fact[]) {
  const map = new Map<string, string[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.tenant, row.assignment, row.learner, row.attempt, row.kind]);
    const group = map.get(key) ?? [];
    group.push(JSON.stringify(row, Object.keys(row).sort()));
    map.set(key, group);
  }
  return map;
}
export function audit(plan: Case[], observed: Fact[]) {
  const expected: Fact[] = [];
  const seen = new Set<string>(),
    receipts = new Set<string>();
  const counts = {
    confirmed: 0,
    final: 0,
    pending: 0,
    outstanding: 0,
    manual: 0,
    held: 0,
    effective: 0,
  };
  function unique(id?: string): asserts id is string {
    if (!id || receipts.has(id)) throw Error("Missing or repeated receipt in plan");
    receipts.add(id);
  }
  for (const { tenant, assignment, learner, attempt, state, saves, receipt, scores } of plan) {
    const key = { tenant, assignment, learner, attempt };
    if (!attempt || seen.has(attempt)) throw Error("Invalid attempt in plan");
    seen.add(attempt);
    if (state === "withdrawn") continue;
    for (const save of saves) {
      unique(save.receipt);
      expected.push({ ...key, kind: "save", ...save });
    }
    if (state === "offline") {
      counts.outstanding++;
      continue;
    }
    unique(receipt);
    counts.confirmed++;
    expected.push({ ...key, kind: "submission", receipt });
    if (state === "queued") {
      counts.pending++;
      expected.push({ ...key, kind: "pending", receipt });
      continue;
    }
    const manual = state === "manual";
    if (!manual && (!scores.length || !scores.every(Number.isFinite)))
      throw Error("Missing score in plan");
    expected.push({
      ...key,
      kind: "result",
      receipt,
      manual,
      score: manual ? null : scores.at(-1)!,
    });
    if (manual) {
      counts.manual++;
      continue;
    }
    counts.final++;
    if (state === "held") {
      counts.held++;
      continue;
    }
    counts.effective++;
    scores.forEach((score, revision) =>
      expected.push({
        ...key,
        kind: "grade",
        receipt,
        revision,
        score,
        effective: revision === scores.length - 1,
      }),
    );
  }
  const wanted = index(expected),
    got = index(observed),
    errors: string[] = [];
  for (const key of new Set([...wanted.keys(), ...got.keys()])) {
    const a = wanted.get(key) ?? [],
      b = got.get(key) ?? [];
    if (JSON.stringify(a.sort()) !== JSON.stringify(b.sort())) {
      const [, , , attempt, kind] = JSON.parse(key);
      errors.push(
        attempt +
          " " +
          kind +
          " " +
          (a.length > b.length ? "missing" : a.length < b.length ? "extra" : "mismatch"),
      );
    }
  }
  return { errors, counts: errors.length ? null : counts };
}

export interface Sample {
  phase: string;
  start: number;
  end: number;
  ok: boolean;
}
export function summarize(samples: Sample[], timeout: number) {
  return [...new Set(samples.map((s) => s.phase))].map((phase) => {
    const group = samples.filter((s) => s.phase === phase);
    const times = group.map((s) => s.end - s.start).sort((a, b) => a - b);
    const seconds =
      (Math.max(...group.map((s) => s.end)) - Math.min(...group.map((s) => s.start))) / 1000;
    const failures = group.filter((s) => !s.ok || s.end - s.start > timeout).length;
    const rate = (n: number) => (seconds ? Number((n / seconds).toFixed(2)) : null);
    const p = (q: number) => times[Math.ceil(q * times.length) - 1];
    return {
      phase,
      n: group.length,
      failures,
      timeouts: times.filter((t) => t > timeout).length,
      offeredPerSecond: rate(group.length),
      achievedPerSecond: rate(group.length - failures),
      p50: p(0.5),
      p95: p(0.95),
      p99: p(0.99),
    };
  });
}
