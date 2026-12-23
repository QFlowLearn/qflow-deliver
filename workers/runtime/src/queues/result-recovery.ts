import { ResultDependencyError } from "../results/result-failure";

const retryDelays = [5, 15];

/** A failed job is safe to acknowledge only after the operator can see it in D1. */
export async function settleResultFailure(
  message: Message<unknown>,
  error: unknown,
  persistFailure: () => Promise<void>,
): Promise<"retrying" | "failed"> {
  const delaySeconds = retryDelays[message.attempts - 1];
  if (error instanceof ResultDependencyError && delaySeconds !== undefined) {
    message.retry({ delaySeconds });
    return "retrying";
  }
  try {
    await persistFailure();
  } catch (cause) {
    console.error("Could not persist result failure", message.id, cause);
    // Leave undurable failures to the queue's retry limit and dead-letter queue.
    message.retry({ delaySeconds: 30 });
    return "retrying";
  }
  message.ack();
  return "failed";
}
