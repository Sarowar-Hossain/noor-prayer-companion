// Google sign-in for the desktop app without any secret in the app:
//
//   app    -> opens browser: GET /v1/auth/google/start?port&state&challenge   (PKCE S256)
//   server -> Google consent -> GET /v1/auth/google/callback?code&state
//   server verifies Google, makes a 2-minute one-time login code, and redirects to
//             http://127.0.0.1:<port>/callback?code&state   (the app's loopback listener)
//   app    -> POST /v1/auth/exchange { code, verifier }  -> normal session tokens
//
// The code is useless without the PKCE verifier that never left the app.
import { Hono } from 'hono';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Env } from '../context.js';
import { clientIp } from '../context.js';
import { authTokens } from '../db/schema.js';
import { userForGoogleProfile } from '../auth/google-account.js';
import { ApiError } from '../lib/errors.js';
import { newId, randomToken, sha256 } from '../lib/ids.js';
import { deviceSchema, signedIn } from './auth.js';

const STATE_TTL_MS = 10 * 60 * 1000;
const CODE_TTL_MS = 2 * 60 * 1000;
const b64 = (value: string) => Buffer.from(value).toString('base64url');

interface FlowState { p: number; s: string; c: string; e: number }

function signState(secret: string, state: FlowState) {
  const payload = b64(JSON.stringify(state));
  return `${payload}.${createHmac('sha256', secret).update(`gstate:${payload}`).digest('base64url')}`;
}

function readState(secret: string, value: string): FlowState | null {
  const [payload, sig] = value.split('.');
  if (!payload || !sig) return null;
  const expected = createHmac('sha256', secret).update(`gstate:${payload}`).digest('base64url');
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const state = JSON.parse(Buffer.from(payload, 'base64url').toString()) as FlowState;
    return state.e > Date.now() ? state : null;
  } catch {
    return null;
  }
}

const startQuery = z.object({
  port: z.coerce.number().int().min(1024).max(65535),
  state: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/),
  challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

const loopback = (port: number, params: Record<string, string>) => `http://127.0.0.1:${port}/callback?${new URLSearchParams(params)}`;

export const googleFlowRoutes = new Hono<Env>()
  .get('/google/start', (c) => {
    const { config } = c.var.deps;
    if (!config.GOOGLE_WEB_CLIENT_ID || !config.GOOGLE_WEB_CLIENT_SECRET) {
      throw new ApiError(503, 'google_not_configured', 'Google sign-in is not set up on this server yet.');
    }
    const query = startQuery.parse(c.req.query());
    const state = signState(config.JWT_SECRET, { p: query.port, s: query.state, c: query.challenge, e: Date.now() + STATE_TTL_MS });
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id: config.GOOGLE_WEB_CLIENT_ID, redirect_uri: `${config.PUBLIC_URL}/v1/auth/google/callback`, response_type: 'code',
      scope: 'openid email profile', state, prompt: 'select_account',
    }).toString();
    return c.redirect(url.toString(), 302);
  })

  .get('/google/callback', async (c) => {
    const { config, db, google, limiter } = c.var.deps;
    const state = readState(config.JWT_SECRET, c.req.query('state') ?? '');
    if (!state) return c.html('<p>This sign-in link has expired. Go back to Noor and try again.</p>', 400);
    const fail = (reason: string) => c.redirect(loopback(state.p, { error: reason, state: state.s }), 302);
    const googleCode = c.req.query('code');
    if (c.req.query('error') || !googleCode) return fail('access_denied');
    try {
      limiter.check(`google-callback:${clientIp(c)}`, 30, 15 * 60 * 1000);
    } catch {
      return fail('rate_limited');
    }

    const response = await c.var.deps.fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: googleCode, client_id: config.GOOGLE_WEB_CLIENT_ID, client_secret: config.GOOGLE_WEB_CLIENT_SECRET,
        redirect_uri: `${config.PUBLIC_URL}/v1/auth/google/callback`, grant_type: 'authorization_code',
      }),
    }).catch(() => null);
    const body = response?.ok ? ((await response.json().catch(() => null)) as { id_token?: string } | null) : null;
    const profile = body?.id_token ? await google(body.id_token) : null;
    if (!profile) return fail('google_failed');
    if (!profile.emailVerified) return fail('google_email_unverified');

    const userId = await userForGoogleProfile(db, profile);
    const code = randomToken();
    await db.insert(authTokens).values({ id: newId(), userId, purpose: 'login_code', tokenHash: sha256(code), data: { challenge: state.c }, expiresAt: new Date(Date.now() + CODE_TTL_MS) });
    return c.redirect(loopback(state.p, { code, state: state.s }), 302);
  })

  .post('/exchange', async (c) => {
    const body = z.object({ code: z.string().min(20).max(100), verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/), device: deviceSchema }).parse(await c.req.json());
    const { db, limiter } = c.var.deps;
    limiter.check(`exchange:${clientIp(c)}`, 30, 15 * 60 * 1000);
    // Single use: the update succeeds for exactly one caller.
    const [token] = await db.update(authTokens).set({ usedAt: new Date() })
      .where(and(eq(authTokens.tokenHash, sha256(body.code)), eq(authTokens.purpose, 'login_code'), isNull(authTokens.usedAt), gt(authTokens.expiresAt, new Date())))
      .returning();
    const challenge = createHash('sha256').update(body.verifier).digest('base64url');
    if (!token || token.data.challenge !== challenge) throw new ApiError(401, 'invalid_code', 'Sign-in did not complete. Please try again.');
    return signedIn(c, token.userId, body.device);
  });
