export const accessDimensions = {
  os: "Operating system",
  browser: "Browser",
  technology: "Assistive technology",
  interaction: "Interaction",
  accommodation: "Accommodation",
  security: "Security mode",
  task: "Task",
};
export type AccessScenario = Record<keyof typeof accessDimensions, string>;
export const accessResults = ["Untested", "Tested", "Blocked", "Alternative available"] as const;
export type AccessResult = (typeof accessResults)[number];
export type AccessReview = AccessScenario & {
  id: number;
  scenario: string;
  recorded: string;
  actor: string;
  status: AccessResult;
  owner: string;
  build: string;
  date: string;
  limitation: string;
  remediation: string;
  evidence: string;
  dependencies: string[];
  independent: boolean;
};
export type AccessMatrix = {
  history: AccessReview[];
  versions: Record<string, string>;
  rows: (AccessReview & { changed: string[] })[];
};
export function accessStatement(matrix: AccessMatrix) {
  return matrix.rows.map((r) => ({
    ...Object.fromEntries(
      Object.keys(accessDimensions).map((k) => [k, r[k as keyof AccessScenario]]),
    ),
    scenario: r.scenario,
    revision: r.id,
    status: r.changed.length ? "Retest required" : r.status,
    build: r.build,
    date: r.date,
    limitation: r.limitation,
    remediation: r.remediation,
    independent: r.independent,
    dependencies: r.dependencies,
    changed: r.changed,
  }));
}
