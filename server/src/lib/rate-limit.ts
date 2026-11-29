import { ApiError } from './errors.js';

/**
 * Fixed-window counters kept in this process. Enough for one API process; with
 * several processes behind a proxy, move this to Postgres or Redis.
 */
export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();

  check(key: string, max: number, windowMs: number, now = Date.now()) {
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + windowMs });
      if (this.hits.size > 50_000) this.sweep(now);
      return;
    }
    entry.count += 1;
    if (entry.count > max) {
      const retry = Math.ceil((entry.resetAt - now) / 1000);
      throw new ApiError(429, 'rate_limited', `Too many attempts. Try again in ${retry} s.`, { retryAfterSeconds: retry });
    }
  }

  private sweep(now: number) {
    for (const [key, entry] of this.hits) if (entry.resetAt <= now) this.hits.delete(key);
  }
}
