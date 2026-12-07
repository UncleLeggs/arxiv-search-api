/**
 * Request coalescing, a.k.a. "single flight".
 *
 * A TTL cache alone does not stop a stampede. Checking the cache and
 * filling it are two separate steps, and `await` between them is a
 * scheduling point — so N concurrent requests for the same cold key all
 * miss, all call upstream, and all write the same answer back. The rate
 * limiter then makes it worse by spacing those N redundant calls out, so
 * the last caller waits N intervals for data the first already had.
 *
 * Single flight closes that window: the first caller for a key runs the
 * task, and everyone arriving while it is in progress gets the very same
 * promise. One upstream call, one answer, shared.
 *
 * This matters more the more hostile the upstream is. Against a
 * cooperative API it wastes bandwidth; against a source that rate-limits
 * or bans by IP it wastes the budget the limiter exists to protect.
 *
 * Node makes this far shorter than the Ruby equivalent, which needs a
 * Mutex and a condition variable: a Promise is already "a value that
 * several awaiters can share", so handing out the same promise *is* the
 * whole mechanism.
 */
export class SingleFlight<T> {
  private readonly inflight = new Map<string, Promise<T>>();

  run(key: string, task: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key);
    if (existing) return existing; // join the call already in progress

    // `Promise.resolve().then(task)` defers invoking `task` to a
    // microtask, which guarantees the map is populated before the task
    // can run — and therefore before `finally` can try to clear it.
    const flight = Promise.resolve()
      .then(task)
      .finally(() => {
        // Deregister as soon as it settles, so the next caller starts a
        // fresh flight rather than joining a finished one. A rejection is
        // shared with every current awaiter, then forgotten — we do not
        // cache the failure.
        this.inflight.delete(key);
      });

    this.inflight.set(key, flight);
    return flight;
  }

  /** Number of calls currently in progress. Exposed for the tests. */
  get size(): number {
    return this.inflight.size;
  }
}
