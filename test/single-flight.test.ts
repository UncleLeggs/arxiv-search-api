import { describe, it, expect } from 'vitest';
import { SingleFlight } from '../src/lib/single-flight';

/** A promise plus the handles to settle it from outside. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('SingleFlight', () => {
  it('returns the task result', async () => {
    const flights = new SingleFlight<string>();
    await expect(flights.run('k', async () => 'value')).resolves.toBe('value');
  });

  it('runs the task again once the first call has settled', async () => {
    const flights = new SingleFlight<number>();
    let calls = 0;

    await flights.run('k', async () => ++calls);
    await flights.run('k', async () => ++calls);

    expect(calls).toBe(2);
  });

  it('keeps no state once a call settles', async () => {
    const flights = new SingleFlight<string>();
    await flights.run('k', async () => 'v');

    expect(flights.size).toBe(0);
  });

  // --- the behaviour the whole class exists for ---
  it('runs the task once for many concurrent callers on the same key', async () => {
    const flights = new SingleFlight<string>();
    const gate = deferred<void>();
    let calls = 0;

    const callers = Array.from({ length: 8 }, () =>
      flights.run('same-key', async () => {
        calls += 1;
        await gate.promise; // hold the flight open so everyone piles in
        return 'shared';
      }),
    );

    expect(flights.size).toBe(1);
    gate.resolve();

    expect(await Promise.all(callers)).toEqual(Array(8).fill('shared'));
    expect(calls).toBe(1);
  });

  it('does not coalesce different keys', async () => {
    const flights = new SingleFlight<number>();
    let calls = 0;

    await Promise.all(
      [0, 1, 2, 3].map((i) => flights.run(`key-${i}`, async () => ++calls)),
    );

    expect(calls).toBe(4);
  });

  it('gives every waiter the leader’s rejection, then forgets it', async () => {
    const flights = new SingleFlight<string>();
    const gate = deferred<void>();

    const callers = Array.from({ length: 4 }, () =>
      flights
        .run('k', async () => {
          await gate.promise;
          throw new Error('upstream is down');
        })
        .catch((e: Error) => e.message),
    );

    gate.resolve();
    expect(await Promise.all(callers)).toEqual(Array(4).fill('upstream is down'));

    // A failure is shared with the current awaiters, not cached.
    expect(flights.size).toBe(0);
    await expect(flights.run('k', async () => 'fresh')).resolves.toBe('fresh');
  });
});
