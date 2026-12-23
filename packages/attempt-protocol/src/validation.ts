import type { AttemptEventCommitResponse, AttemptEventEnvelope } from "./attempt-events";
import type { AttemptStatus } from "./bootstrap";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isNonemptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function isTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d\d-\d\dT/.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

export function isSequence(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function isItemRef(value: unknown): boolean {
  return isRecord(value) && isNonemptyString(value.itemId) && isNonemptyString(value.itemHref);
}

const statuses = new Set<string>([
  "active",
  "soft_closed",
  "accepting_late_within_grace",
  "submitted",
  "expired_pending_recovery",
  "reopened",
] satisfies AttemptStatus[]);

function hasCommitState(value: Record<string, unknown>, attemptId: string) {
  const { timing, deliveryPreferences } = value;
  return (
    value.attemptId === attemptId &&
    isItemRef(value.currentItemRef) &&
    (value.highestCommittedSequence === 0 || isSequence(value.highestCommittedSequence)) &&
    typeof value.attemptStatus === "string" &&
    statuses.has(value.attemptStatus) &&
    isRecord(timing) &&
    (timing.startedAt === null || isTimestamp(timing.startedAt)) &&
    (timing.expiresAt === null || isTimestamp(timing.expiresAt)) &&
    (timing.remainingTimeSeconds === null || Number.isFinite(timing.remainingTimeSeconds)) &&
    (deliveryPreferences === undefined ||
      (isRecord(deliveryPreferences) &&
        (deliveryPreferences.keywordTranslationLanguage === null ||
          isNonemptyString(deliveryPreferences.keywordTranslationLanguage))))
  );
}

function isReceipt(value: Record<string, unknown>, attemptId: string) {
  return (
    value.outcome === "accepted" &&
    hasCommitState(value, attemptId) &&
    isNonemptyString(value.receiptId) &&
    isNonemptyString(value.acceptedEventId) &&
    isSequence(value.acceptedSequenceNumber) &&
    value.highestCommittedSequence === value.acceptedSequenceNumber &&
    isTimestamp(value.serverTimestamp)
  );
}

/** Validate the authoritative frontier before it can prune offline work. */
export function isCommitResponse(
  value: unknown,
  event: AttemptEventEnvelope,
): value is AttemptEventCommitResponse {
  if (!isRecord(value)) return false;
  if (value.outcome === "accepted") {
    return (
      isReceipt(value, event.attemptId) &&
      value.acceptedEventId === event.eventId &&
      value.acceptedSequenceNumber === event.sequenceNumber
    );
  }
  const highest = value.highestCommittedSequence;
  if (
    !hasCommitState(value, event.attemptId) ||
    typeof highest !== "number" ||
    value.expectedNextSequence !== highest + 1 ||
    value.requestedSequenceNumber !== event.sequenceNumber
  )
    return false;
  switch (value.outcome) {
    case "duplicate": {
      const receipt = value.storedReceipt;
      return (
        isRecord(receipt) &&
        isReceipt(receipt, event.attemptId) &&
        isSequence(receipt.acceptedSequenceNumber) &&
        receipt.acceptedSequenceNumber <= highest
      );
    }
    case "stale_sequence":
      return event.sequenceNumber <= highest;
    case "gap":
      return value.replayFromSequenceNumber === highest + 1 && event.sequenceNumber > highest + 1;
    case "stale_session":
      return (
        value.requestedClientSessionId === event.clientSessionId &&
        (value.currentClientSessionId === null || isNonemptyString(value.currentClientSessionId))
      );
    case "late_preserved":
      return isTimestamp(value.serverTimestamp);
    default:
      return false;
  }
}
