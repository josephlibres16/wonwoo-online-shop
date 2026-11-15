// A small in-process queue for heavy work (security review X4). Receipt checks download the file and
// decode it on the main thread; without a cap, many at once hold every downloaded file in memory and
// stall every other request behind seconds of decoding. At most `maxActive` tasks run; up to
// `maxWaiting` more wait their turn; beyond that the caller is told to come back (GateFullError).

export class GateFullError extends Error {
  constructor() {
    super('busy');
  }
}

export function createGate(maxActive: number, maxWaiting: number) {
  let active = 0;
  const waiting: Array<() => void> = [];

  return {
    async run<T>(task: () => Promise<T> | T): Promise<T> {
      if (active >= maxActive) {
        if (waiting.length >= maxWaiting) throw new GateFullError();
        // The finishing task hands its place over directly, so `active` stays the same.
        await new Promise<void>((resolve) => waiting.push(resolve));
      } else {
        active += 1;
      }
      try {
        return await task();
      } finally {
        const next = waiting.shift();
        if (next) next();
        else active -= 1;
      }
    },
    /** For tests: how many run and wait now. */
    stats: () => ({ active, waiting: waiting.length }),
  };
}
