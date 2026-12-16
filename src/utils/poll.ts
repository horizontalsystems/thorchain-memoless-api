export interface PollOptions {
  intervalMs: number;
  timeoutMs: number;
}

/**
 * How long to wait for a registration to show in the THORNode API. The RPC node that confirmed the
 * transaction and the API node that answers the read are different machines behind a gateway, and
 * the API one can be a block (~6 s) behind: until it catches up it answers as if the memo had never
 * been registered. Two blocks of patience; callers keep a budget of their own for the whole call.
 */
export const REGISTRATION_VISIBLE: PollOptions = { intervalMs: 1000, timeoutMs: 12000 };

/**
 * Calls `read` until `done` accepts its result or `timeoutMs` is over, a read still running then
 * included. Returns the last result if there was one (the caller decides what an unaccepted one
 * means), else throws the last error.
 */
export async function pollUntil<T>(
  label: string,
  read: () => Promise<T>,
  done: (result: T) => boolean,
  { intervalMs, timeoutMs }: PollOptions = REGISTRATION_VISIBLE
): Promise<T> {
  const startedAt = Date.now();
  let last: { value: T } | undefined;
  let lastError: unknown = new Error(`${label}: no answer within ${timeoutMs}ms`);

  for (let attempt = 1; ; attempt++) {
    try {
      const outcome = await withinMs(read(), timeoutMs - (Date.now() - startedAt));
      if (outcome) {
        last = outcome;
        if (done(outcome.value)) {
          if (attempt > 1) console.log(`⏳ [poll] ${label}: ready on attempt ${attempt}, after ${Date.now() - startedAt}ms`);
          return outcome.value;
        }
      }
    } catch (error) {
      lastError = error;
    }

    const elapsed = Date.now() - startedAt;
    if (elapsed + intervalMs >= timeoutMs) {
      console.warn(`⏳ [poll] ${label}: still not ready after ${attempt} attempts, ${elapsed}ms`);
      if (last) return last.value;
      throw lastError;
    }
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
}

/** The result, or undefined when it takes longer than `ms`; a later answer or failure is ignored. */
async function withinMs<T>(promise: Promise<T>, ms: number): Promise<{ value: T } | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<undefined>(resolve => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  try {
    return await Promise.race([promise.then(value => ({ value })), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
