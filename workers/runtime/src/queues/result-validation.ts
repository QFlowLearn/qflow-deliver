import { isRecord, isSequence, isTimestamp, isNonemptyString } from "@harbor/attempt-protocol";
import type { ResultExportEnvelope } from "./result-export";
import type { SubmitFinalizationEnvelope } from "./submit-finalization-outbox";

export function isSubmitEnvelope(body: unknown): body is SubmitFinalizationEnvelope {
  return (
    isRecord(body) &&
    isNonemptyString(body.attemptId) &&
    isNonemptyString(body.receiptId) &&
    (body.eventType === "submit.requested" || body.eventType === "timing.auto-submit.requested") &&
    isSequence(body.acceptedSequenceNumber) &&
    isTimestamp(body.submittedAt)
  );
}

export function isExportEnvelope(body: unknown): body is ResultExportEnvelope {
  return (
    isRecord(body) &&
    isNonemptyString(body.attemptId) &&
    isNonemptyString(body.exportId) &&
    isNonemptyString(body.sourceReceiptId)
  );
}

// Untrusted identities must never be used to mark a real job failed.
export class InvalidResultEnvelope extends Error {}

export function rejectResultMessage(message: Message<unknown>, queue: string) {
  console.error(
    JSON.stringify({
      alert: "invalid-result-message",
      queue,
      messageId: message.id,
      attempts: message.attempts,
    }),
  );
  message.retry({ delaySeconds: 30 });
}
