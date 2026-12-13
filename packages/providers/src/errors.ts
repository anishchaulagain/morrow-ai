/**
 * Provider failures split into two kinds: those where trying again might work
 * (rate limits, timeouts, 5xx, dropped sockets) and those where it never will
 * (bad request, auth, unknown model). Retrying the second kind just burns time
 * and, on a paid endpoint, money — so the distinction is carried explicitly
 * rather than guessed at the call site.
 */
export class ProviderError extends Error {
  readonly retryable: boolean;
  readonly status: number | undefined;
  readonly provider: string;

  constructor(
    message: string,
    options: { provider: string; retryable: boolean; status?: number; cause?: unknown },
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ProviderError';
    this.provider = options.provider;
    this.retryable = options.retryable;
    this.status = options.status;
  }
}

/** Raised when a model's output cannot be coerced into the requested schema. */
export class SchemaViolationError extends Error {
  readonly rawText: string;
  readonly issues: readonly string[];

  constructor(message: string, options: { rawText: string; issues: readonly string[] }) {
    super(message);
    this.name = 'SchemaViolationError';
    this.rawText = options.rawText;
    this.issues = options.issues;
  }
}

/** 408 and 429 are transient; 5xx is the server's problem, not the request's. */
export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}
