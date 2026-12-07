import { gatewayTimeout, upstreamError } from './errors';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Serializes upstream calls so at least `minIntervalMs` passes between them.
 * arXiv explicitly asks API clients to self-throttle; this is that, in one place.
 */
export class RateLimiter {
  private chain: Promise<unknown> = Promise.resolve();
  private last = 0;

  constructor(private readonly minIntervalMs: number) {}

  schedule<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(async () => {
      const wait = this.last + this.minIntervalMs - Date.now();
      if (wait > 0) await sleep(wait);
      this.last = Date.now();
      return task();
    });
    // Keep the chain alive even if a task rejects.
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

/** GET a URL as text, with an AbortController timeout and a descriptive UA. */
export async function fetchText(
  url: string,
  opts: { timeoutMs: number; userAgent: string },
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': opts.userAgent, Accept: 'application/atom+xml' },
    });
    if (!res.ok) {
      throw upstreamError(`arXiv responded with HTTP ${res.status}`);
    }
    return await res.text();
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw gatewayTimeout(`arXiv did not respond within ${opts.timeoutMs}ms`);
    }
    if (err && typeof err === 'object' && 'status' in err) throw err; // already an ApiError
    throw upstreamError(`Could not reach arXiv: ${(err as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}
