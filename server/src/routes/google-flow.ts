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
import { getCookie, deleteCookie } from 'hono/cookie';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Config } from '../config.js';
import type { Ctx, Env } from '../context.js';
import { clientIp } from '../context.js';
import { authIdentities, authTokens, users } from '../db/schema.js';
import type { GoogleProfile } from '../auth/google.js';
import { ADMIN_OAUTH_COOKIE, canUseAdminPanel, isAllowlistedAdmin, startAdminSession } from '../admin/session.js';
import { userForGoogleProfile } from '../auth/google-account.js';
import { ApiError } from '../lib/errors.js';
import { newId, randomToken, sha256 } from '../lib/ids.js';
import { deviceSchema, signedIn } from './auth.js';

const STATE_TTL_MS = 10 * 60 * 1000;
const CODE_TTL_MS = 2 * 60 * 1000;
const b64 = (value: string) => Buffer.from(value).toString('base64url');

/**
 * Signed state carried through Google. Desktop flow: p = loopback port, s = the app's
 * state, c = PKCE challenge. Admin panel flow: a = nonce also held in a cookie.
 */
interface FlowState { p?: number; s?: string; c?: string; a?: string; e: number }

export function signState(secret: string, state: FlowState) {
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

/** Google's consent page for our web client; both flows come back to /v1/auth/google/callback. */
export function googleAuthorizeUrl(config: Config, state: string) {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: config.GOOGLE_WEB_CLIENT_ID, redirect_uri: `${config.PUBLIC_URL}/v1/auth/google/callback`, response_type: 'code',
    scope: 'openid email profile', state, prompt: 'select_account',
  }).toString();
  return url.toString();
}

/** Exchanges Google's code for an ID token and verifies it. */
async function googleProfileFor(c: Ctx, code: string): Promise<GoogleProfile | null> {
  const { config, google } = c.var.deps;
  const response = await c.var.deps.fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code, client_id: config.GOOGLE_WEB_CLIENT_ID, client_secret: config.GOOGLE_WEB_CLIENT_SECRET,
      redirect_uri: `${config.PUBLIC_URL}/v1/auth/google/callback`, grant_type: 'authorization_code',
    }),
  }).catch(() => null);
  const body = response?.ok ? ((await response.json().catch(() => null)) as { id_token?: string } | null) : null;
  return body?.id_token ? google(body.id_token) : null;
}

const startQuery = z.object({
  port: z.coerce.number().int().min(1024).max(65535),
  state: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/),
  challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

const loopback = (port: number, params: Record<string, string>) => `http://127.0.0.1:${port}/callback?${new URLSearchParams(params)}`;

const adminBack = (c: Ctx, error: string) => c.redirect(`/admin/login?${new URLSearchParams({ error })}`, 302);

/**
 * Admin panel branch of the callback. Only an allowlisted, Google-verified address gets
 * in. The panel cookie is SameSite=Strict, so the last hop to /admin is a same-site
 * navigation from a tiny page (a redirect chain that began at Google would drop it).
 */
async function adminCallback(c: Ctx, state: FlowState) {
  const { config, db, limiter } = c.var.deps;
  const cookieNonce = getCookie(c, ADMIN_OAUTH_COOKIE) ?? '';
  deleteCookie(c, ADMIN_OAUTH_COOKIE, { path: '/v1/auth/google' });
  if (!state.a || cookieNonce.length !== state.a.length || !timingSafeEqual(Buffer.from(cookieNonce), Buffer.from(state.a))) {
    return adminBack(c, 'Sign-in expired or was started in another browser. Please try again.');
  }
  const code = c.req.query('code');
  if (c.req.query('error') || !code) return adminBack(c, 'Google sign-in was cancelled.');
  try {
    limiter.check(`google-callback:${clientIp(c)}`, 30, 15 * 60 * 1000);
  } catch {
    return adminBack(c, 'Too many attempts. Try again later.');
  }
  const profile = await googleProfileFor(c, code);
  if (!profile || !profile.emailVerified) return adminBack(c, 'Google sign-in could not be verified.');
  const email = profile.email.toLowerCase();
  if (!isAllowlistedAdmin(email, config)) return adminBack(c, 'This Google account cannot use the admin panel.');

  // The address is the owner's (allowlist set by them, ownership just proven by Google):
  // make sure it is an active admin linked to this Google account. Its password, if any, stays.
  const [existing] = await db.select().from(users).where(sql`lower(${users.email}) = ${email}`);
  const userId = existing?.id ?? newId();
  await db.transaction(async (tx) => {
    if (existing) await tx.update(users).set({ role: 'admin', emailVerified: true }).where(eq(users.id, userId));
    else await tx.insert(users).values({ id: userId, email, emailVerified: true, displayName: profile.name, avatarUrl: profile.picture, role: 'admin' });
    const [linked] = await tx.select({ id: authIdentities.id }).from(authIdentities).where(and(eq(authIdentities.provider, 'google'), eq(authIdentities.subject, profile.sub)));
    if (!linked) await tx.insert(authIdentities).values({ id: newId(), userId, provider: 'google', subject: profile.sub });
  });
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user || !canUseAdminPanel(user, config)) return adminBack(c, 'This account is disabled.');
  await startAdminSession(c, userId);
  return c.html('<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/admin"><title>Noor admin</title><p>Signed in. <a href="/admin">Continue</a></p>');
}

export const googleFlowRoutes = new Hono<Env>()
  .get('/google/start', (c) => {
    const { config } = c.var.deps;
    if (!config.GOOGLE_WEB_CLIENT_ID || !config.GOOGLE_WEB_CLIENT_SECRET) {
      throw new ApiError(503, 'google_not_configured', 'Google sign-in is not set up on this server yet.');
    }
    const query = startQuery.parse(c.req.query());
    return c.redirect(googleAuthorizeUrl(config, signState(config.JWT_SECRET, { p: query.port, s: query.state, c: query.challenge, e: Date.now() + STATE_TTL_MS })), 302);
  })

  .get('/google/callback', async (c) => {
    const { config, db, limiter } = c.var.deps;
    const state = readState(config.JWT_SECRET, c.req.query('state') ?? '');
    if (!state) return c.html('<p>This sign-in link has expired. Go back to Noor and try again.</p>', 400);
    if (state.a) return adminCallback(c, state);
    if (!state.p || !state.s || !state.c) return c.html('<p>This sign-in link is not valid.</p>', 400);
    const port = state.p;
    const appState = state.s;
    const fail = (reason: string) => c.redirect(loopback(port, { error: reason, state: appState }), 302);
    const googleCode = c.req.query('code');
    if (c.req.query('error') || !googleCode) return fail('access_denied');
    try {
      limiter.check(`google-callback:${clientIp(c)}`, 30, 15 * 60 * 1000);
    } catch {
      return fail('rate_limited');
    }
    const profile = await googleProfileFor(c, googleCode);
    if (!profile) return fail('google_failed');
    if (!profile.emailVerified) return fail('google_email_unverified');

    const userId = await userForGoogleProfile(db, profile);
    const code = randomToken();
    await db.insert(authTokens).values({ id: newId(), userId, purpose: 'login_code', tokenHash: sha256(code), data: { challenge: state.c }, expiresAt: new Date(Date.now() + CODE_TTL_MS) });
    return c.redirect(loopback(port, { code, state: appState }), 302);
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
