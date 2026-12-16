const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const DEFAULT_REGISTRATIONS_PER_HOUR = 60;
export const DEFAULT_REGISTRATIONS_PER_DAY = 600;

export class RegistrationBudgetError extends Error {
  constructor(limit: number, period: 'hour' | 'day') {
    super(`Registration limit reached (${limit} per ${period})`);
    this.name = 'RegistrationBudgetError';
  }
}

/**
 * Caps how many registrations the hot wallet pays for, over a rolling hour and a rolling day, for
 * all callers together. The request rate limit cannot do this: it counts per IP, and a backend on
 * the same host is usually exempt from it. Where such a backend is configured, everyone else gets at
 * most half of each limit, so the public cannot lock it out. Kept in memory, so a restart starts the
 * count again.
 */
export class RegistrationBudget {
  private spent: { at: number; outside: boolean }[] = [];

  constructor(
    private readonly perHour = limitFromEnv('REGISTRATION_LIMIT_PER_HOUR', DEFAULT_REGISTRATIONS_PER_HOUR),
    private readonly perDay = limitFromEnv('REGISTRATION_LIMIT_PER_DAY', DEFAULT_REGISTRATIONS_PER_DAY)
  ) {}

  /**
   * Counts one registration, or throws RegistrationBudgetError and counts nothing. Taken before the
   * broadcast, so parallel requests cannot overshoot; the returned function gives it back when the
   * registration turned out to cost nothing.
   */
  consume(outside = false): () => void {
    const now = Date.now();
    this.spent = this.spent.filter(entry => now - entry.at < DAY_MS);

    this.check(this.spent, this.perDay, 'day', outside);
    this.check(this.spent.filter(entry => now - entry.at < HOUR_MS), this.perHour, 'hour', outside);

    const entry = { at: now, outside };
    this.spent.push(entry);
    return () => {
      this.spent = this.spent.filter(other => other !== entry);
    };
  }

  private check(spent: { outside: boolean }[], limit: number, period: 'hour' | 'day', outside: boolean): void {
    if (limit === 0) return;
    if (spent.length >= limit) throw new RegistrationBudgetError(limit, period);

    const share = Math.ceil(limit / 2);
    if (outside && spent.filter(entry => entry.outside).length >= share) {
      throw new RegistrationBudgetError(share, period);
    }
  }
}

/** A whole number from the environment; 0 turns the limit off. A typo stops the start, not the limit. */
function limitFromEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  if (!/^\d+$/.test(raw)) throw new Error(`${name} must be a whole number (0 = no limit), got "${raw}"`);
  return parseInt(raw, 10);
}
