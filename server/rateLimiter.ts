function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  shouldRetry?: (err: unknown) => boolean;
  onRetry?: (err: unknown, attempt: number, delayMs: number) => void;
}

/**
 * Client-side sliding-window + minimum-spacing rate limiter.
 * Configured to enforce Angel One SmartAPI historical candle rate limit (~3 requests/sec).
 */
export class RateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly minSpacingMs: number;
  private timestamps: number[] = [];
  private queue: Promise<void> = Promise.resolve();

  constructor(options: {
    maxRequestsPerWindow: number;
    windowMs: number;
    minSpacingMs?: number;
  }) {
    this.maxRequests = options.maxRequestsPerWindow;
    this.windowMs = options.windowMs;
    this.minSpacingMs = options.minSpacingMs ?? Math.ceil(options.windowMs / options.maxRequestsPerWindow);
  }

  schedule<T>(task: () => Promise<T>): Promise<T> {
    const resultPromise = this.queue.then(async () => {
      await this.waitForSlot();
      this.timestamps.push(Date.now());
      return task();
    });
    // Ensure queue continues even if a single task rejects.
    this.queue = resultPromise.then(
      () => undefined,
      () => undefined
    );
    return resultPromise;
  }

  private async waitForSlot(): Promise<void> {
    while (true) {
      const now = Date.now();
      this.timestamps = this.timestamps.filter((ts) => now - ts < this.windowMs);

      const lastTs = this.timestamps[this.timestamps.length - 1];
      const spacingWait = lastTs ? this.minSpacingMs - (now - lastTs) : 0;
      const windowWait =
        this.timestamps.length >= this.maxRequests
          ? this.windowMs - (now - this.timestamps[0]) + 15
          : 0;

      const waitMs = Math.max(spacingWait, windowWait);
      if (waitMs <= 0) return;
      await sleep(waitMs);
    }
  }
}

/**
 * Execute an async function with exponential backoff retry.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const {
    maxRetries = 3,
    baseDelayMs = 600,
    maxDelayMs = 8000,
    shouldRetry = () => true,
    onRetry,
  } = options;

  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= maxRetries || !shouldRetry(err)) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 150);
      const delayMs = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt) + jitter);
      attempt += 1;
      onRetry?.(err, attempt, delayMs);
      await sleep(delayMs);
    }
  }
}
