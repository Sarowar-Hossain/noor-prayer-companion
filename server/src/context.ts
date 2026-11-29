import type { Context } from 'hono';
import type { Db } from './db/client.js';
import type { Config } from './config.js';
import type { GoogleVerifier } from './auth/google.js';
import type { AccessTokens } from './auth/tokens.js';
import type { RateLimiter } from './lib/rate-limit.js';

export interface Deps {
  db: Db;
  config: Config;
  tokens: AccessTokens;
  google: GoogleVerifier;
  limiter: RateLimiter;
  /** Outgoing HTTP (Google token endpoint); injectable for tests. */
  fetch: typeof fetch;
}

export interface AuthUser {
  id: string;
  role: string;
  sessionId: string;
  personalization: boolean;
}

export type Env = { Variables: { deps: Deps; user: AuthUser; csrf: string; adminUser: { id: string; email: string; role: string } } };
export type Ctx = Context<Env>;

/** Client IP for rate limiting. Behind a reverse proxy, the proxy must set X-Forwarded-For. */
export function clientIp(c: Ctx): string {
  if (c.var.deps.config.TRUST_PROXY) {
    const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
    if (forwarded) return forwarded;
  }
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
  return incoming?.socket?.remoteAddress ?? 'unknown';
}
