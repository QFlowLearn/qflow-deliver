import type { DeliveryPolicySnapshot } from "@harbor/attempt-protocol";

/** Project delivery settings without the server's SEB verification material. */
export function projectCandidateDeliveryPolicy(
  policy: DeliveryPolicySnapshot,
): DeliveryPolicySnapshot {
  const { safeExamBrowser, ...candidatePolicy } = policy;
  if (policy.toolkit) {
    const redact = <T extends Partial<import("@harbor/attempt-protocol").ExamTools>>(s: T) =>
      s.reference ? { ...s, reference: { title: "", version: "", text: "" } } : s;
    candidatePolicy.toolkit = {
      exam: redact(policy.toolkit.exam),
      sections: policy.toolkit.sections.map((s) => ({ id: s.id, settings: redact(s.settings) })),
    };
  }
  return safeExamBrowser === undefined
    ? candidatePolicy
    : { ...candidatePolicy, safeExamBrowser: null };
}
