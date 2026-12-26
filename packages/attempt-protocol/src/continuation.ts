export interface ContinuationPolicy {
  version: string;
  minutes: number;
  recovery: string;
  revision: string;
  actor: string;
  at: string;
}
export interface ContinuationPermit extends ContinuationPolicy {
  expires: string;
  issued: string;
  device: string;
}
export interface DeviceRow {
  learner: string;
  name: string;
  room: string;
  attempt: string | null;
  rehearsal?: number;
  prepared: string | null;
  device: string | null;
  expires: string | null;
  revision: string | null;
  seen: string | null;
  receipt: string | null;
  confirmed: string | null;
  result: string | null;
  mark: string | null;
  exception: string | null;
  note: string | null;
  duration: number | null;
  automatic: number;
}
export interface ContinuationReport {
  policy: ContinuationPolicy | null;
  version: string;
  issues: string[];
  inventory: string[];
  rows: DeviceRow[];
  history: { at: string; actor: string; learner: string | null; action: string; reason: string }[];
}
export const collectionActions = [
  "Working offline",
  "Local finish reported",
  "Device collected",
  "Disputed recovery",
  "Resolved by review",
] as const;
export function reconcile(rows: DeviceRow[]) {
  const receipts = new Set<string>(),
    results = new Set<string>();
  const outstanding: DeviceRow[] = [];
  for (const row of rows) {
    if (row.receipt && !receipts.has(row.receipt)) {
      receipts.add(row.receipt);
      if (row.result) results.add(row.result);
      if (
        row.exception === "Disputed recovery" ||
        (row.automatic && row.prepared && row.exception !== "Resolved by review")
      )
        outstanding.push(row);
    } else if (row.attempt || row.mark !== "Absent") outstanding.push(row);
  }
  return { confirmed: receipts.size, graded: results.size, outstanding };
}
export function preparedFor(row: DeviceRow, revision: string | undefined, now: number) {
  return (
    !!row.prepared &&
    !!revision &&
    row.revision === revision &&
    !!row.expires &&
    Date.parse(row.expires) > now
  );
}
export function deviceStatus(row: DeviceRow, revision?: string, now = Date.now()) {
  if (row.exception === "Disputed recovery") return row.exception;
  if (row.automatic && row.prepared && row.exception !== "Resolved by review")
    return "Automatic submission · verify local work";
  if (row.receipt) return row.result ? "Submission received" : "Received · grading pending";
  if (row.exception) return row.exception;
  if (row.attempt && row.prepared)
    return preparedFor(row, revision, now)
      ? "Prepared · awaiting receipt"
      : "Check device and authorization";
  return row.attempt
    ? "Connected start recorded"
    : row.mark === "Absent"
      ? "Marked absent"
      : "No start recorded";
}
