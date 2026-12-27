export const checkAdvice = {
  access:
    "The exam setup blocks an approved tool. Exam staff have been notified privately. Confirm an alternative and repeat practice before the exam.",
  proctor:
    "Allow camera, microphone and screen sharing in desktop Chrome or Edge, or contact staff for an alternative.",
  storage: "Allow site storage and leave private browsing, then check again.",
  connectivity: "Reconnect and check again before opening practice.",
  secure: "Open the approved Safe Exam Browser configuration and retry.",
  audio: "Check your audio output and play the sample again.",
  video: "Use a browser that supports the required video format.",
  exhibit: "Enable images and check the sample exhibit.",
  input: "Try the required input again or request an accessible alternative.",
  unsupported: "This device cannot perform a required check. Try another device or ask for help.",
  submission: "Choose a shape in practice, then submit and wait for the receipt.",
  configuration: "The required setup changed. Repeat the device check.",
  device: "This browser has no matching device check. Run it here.",
} as const;
export type CheckIssue = keyof typeof checkAdvice;
export interface DeviceRequirements {
  toolBlocker?: string;
  proctor?: { support: string; alternative: string; notice: string; retention: string };
  secure: boolean;
  generated: boolean;
  audio: string[];
  video: string[];
  exhibit: boolean;
  inputs: string[];
  supports: string[];
}
export type CheckStatus =
  | "Not checked"
  | "Needs attention"
  | "In progress"
  | "Ready"
  | "Alternative";
export interface CheckSummary {
  caseId?: string;
  status: CheckStatus;
  issue: CheckIssue | null;
  checkedAt: string | null;
  reference: string | null;
  configuration: string;
  help: boolean;
}
export interface StudentCheck extends CheckSummary {
  requirements: DeviceRequirements;
}
export interface CheckRow extends CheckSummary {
  toolPreview?: string[];
  accessReview?: string;
  continuation?: { version: string; status: string; device: string | null; seen: string | null };
  id: string;
  name: string;
  sitting: string;
  alternative: string | null;
  arrangedBy: string | null;
  arrangedAt: string | null;
}
export function nextStep(row: CheckSummary) {
  if (row.status === "Alternative") return "Confirm arrangements with staff.";
  return row.issue
    ? checkAdvice[row.issue]
    : row.status === "Ready"
      ? "Practice received."
      : "Check this device.";
}
export function filterChecks(
  rows: CheckRow[],
  sitting: string,
  status: string,
  issue: string,
  help: boolean,
) {
  return rows.filter(
    (r) =>
      (!sitting || r.sitting === sitting) &&
      (!status || r.status === status) &&
      (!issue || r.issue === issue) &&
      (!help || r.help),
  );
}
export function readinessCsv(rows: CheckRow[]) {
  const escape = (v: string | null) =>
    '"' + (v ?? "").replace(/^([\s]*[=@+-])/, "'$1").replaceAll('"', '""') + '"';
  return [
    [
      "Student",
      "ID",
      "Sitting",
      "Status",
      "Issue",
      "Next action",
      "Checked",
      "Setup",
      "Help",
      "Reference",
    ],
    ...rows.map((r) => [
      r.name,
      r.id,
      r.sitting,
      r.status,
      r.issue,
      nextStep(r),
      r.checkedAt,
      r.configuration,
      r.help ? "Yes" : "No",
      r.reference,
    ]),
  ]
    .map((line) => line.map(escape).join(","))
    .join("\r\n");
}
