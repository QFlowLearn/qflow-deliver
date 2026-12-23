type ResultOperation =
  | "d1-finalize"
  | "d1-ensure"
  | "d1-read"
  | "r2-read"
  | "r2-export"
  | "attempt-read";

/** Only tag operations that can safely run again before publishing a result. */
export class ResultDependencyError extends Error {
  constructor(
    readonly operation: ResultOperation,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "ResultDependencyError";
  }
}

export class ResultInputError extends Error {
  constructor(
    readonly reason:
      | "invalid-snapshot"
      | "missing-content"
      | "invalid-qti"
      | "invalid-responses"
      | "scoring"
      | "missing-record",
    message: string,
  ) {
    super(message);
    this.name = "ResultInputError";
  }
}

export function resultFailureLog(error: unknown) {
  const failure =
    error instanceof ResultDependencyError
      ? error.operation
      : error instanceof ResultInputError
        ? error.reason
        : "unexpected";
  return { failure, error: error instanceof Error ? error.message : String(error) };
}

export async function resultOperation<T>(
  operation: ResultOperation,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (cause) {
    if (cause instanceof TypeError || cause instanceof SyntaxError) throw cause;
    throw new ResultDependencyError(operation, cause);
  }
}

export async function readResultContent(bucket: R2Bucket, key: string): Promise<string | null> {
  return resultOperation("r2-read", async () => {
    const object = await bucket.get(key);
    return object ? object.text() : null;
  });
}
