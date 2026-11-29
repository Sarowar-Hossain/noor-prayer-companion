import type { Config } from './config.js';
import type { Deps } from './context.js';
import { createDb } from './db/client.js';
import { googleVerifier, type GoogleVerifier } from './auth/google.js';
import { AccessTokens } from './auth/tokens.js';
import { RateLimiter } from './lib/rate-limit.js';

export function buildDeps(config: Config, overrides: { google?: GoogleVerifier; fetch?: typeof fetch } = {}) {
  const { db, sql } = createDb(config.DATABASE_URL);
  const deps: Deps = {
    db, config,
    tokens: new AccessTokens(config.JWT_SECRET),
    google: overrides.google ?? googleVerifier([...config.GOOGLE_CLIENT_IDS, config.GOOGLE_WEB_CLIENT_ID].filter(Boolean)),
    limiter: new RateLimiter(),
    fetch: overrides.fetch ?? globalThis.fetch,
  };
  return { deps, close: () => sql.end() };
}
