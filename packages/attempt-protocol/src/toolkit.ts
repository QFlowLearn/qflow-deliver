import type { ExamTools, Toolkit } from "@harbor/content-model";
export type { ExamTools, Toolkit };
export const defaultTools: ExamTools = {
  flags: true,
  eliminate: true,
  highlight: true,
  scratch: false,
  calculator: "none",
  timer: "visible",
  reference: null,
};
export function examTools(policy?: Toolkit, section?: string) {
  return {
    ...(policy?.exam ?? defaultTools),
    ...policy?.sections.find((s) => s.id === section)?.settings,
  };
}
export function toolSummary(t: ExamTools) {
  return (
    [
      t.flags && "Flags",
      t.eliminate && "Cross out choices",
      t.highlight && "Highlight",
      t.scratch && "Notes",
      t.calculator === "basic" && "Basic calculator",
      t.reference && "Reference sheet",
      t.timer === "optional" && "Hide countdown",
    ]
      .filter(Boolean)
      .join(" · ") || "No optional tools"
  );
}
export function toolSections(policy?: Toolkit) {
  return [examTools(policy), ...(policy?.sections ?? []).map((s) => examTools(policy, s.id))];
}
