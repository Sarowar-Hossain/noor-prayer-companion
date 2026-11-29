import { Hono } from 'hono';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Env, Ctx } from '../context.js';
import { clientIp } from '../context.js';
import { authIdentities, sessions, users } from '../db/schema.js';
import { dummyHash, hashPassword, PASSWORD_MAX, PASSWORD_MIN, verifyPassword } from '../auth/password.js';
import { issueSession, revokeSessionFamily, rotateSession, upsertDevice } from '../auth/sessions.js';
import { ApiError, badRequest, forbidden, unauthorized } from '../lib/errors.js';
import { newId } from '../lib/ids.js';
import { requireUser } from '../middleware.js';
import { userForGoogleProfile } from '../auth/google-account.js';
import { publicUser } from './serialize.js';

export const deviceSchema = z.object({
  id: z.string().uuid().optional(),
  platform: z.enum(['windows', 'android', 'ios', 'web']),
  name: z.string().max(100).optional(),
  appVersion: z.string().max(40).optional(),
}).optional();

const email = z.string().trim().toLowerCase().email().max(254);
const password = z.string().min(PASSWORD_MIN, `Password must be at least ${PASSWORD_MIN} characters`).max(PASSWORD_MAX);
const locale = z.string().regex(/^[a-z]{2}(-[A-Za-z]{2})?$/).optional();

const registerBody = z.object({ email, password, displayName: z.string().trim().max(80).optional(), locale, device: deviceSchema });
const loginBody = z.object({ email, password: z.string().min(1).max(PASSWORD_MAX), device: deviceSchema });
const googleBody = z.object({ idToken: z.string().min(20).max(8192), locale, device: deviceSchema });
const refreshBody = z.object({ refreshToken: z.string().min(20).max(200) });

export async function signedIn(c: Ctx, userId: string, device: z.infer<typeof deviceSchema>, status: 200 | 201 = 200) {
  const { db, tokens } = c.var.deps;
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user) throw unauthorized();
  if (user.status !== 'active' || user.deletedAt) throw forbidden('This account is disabled.');
  const deviceId = await upsertDevice(db, user.id, device);
  const issued = await issueSession(db, tokens, { userId: user.id, role: user.role, deviceId, userAgent: c.req.header('user-agent') ?? '' });
  return c.json({ user: publicUser(user), ...issued }, status);
}

const findUserByEmail = (c: Ctx, address: string) =>
  c.var.deps.db.select().from(users).where(sql`lower(${users.email}) = ${address.toLowerCase()}`).then((rows) => rows[0]);

export const authRoutes = new Hono<Env>()
  .post('/register', async (c) => {
    const body = registerBody.parse(await c.req.json());
    const { db, limiter } = c.var.deps;
    limiter.check(`register:${clientIp(c)}`, 10, 60 * 60 * 1000);
    if (await findUserByEmail(c, body.email)) throw new ApiError(409, 'email_taken', 'An account with this email already exists. Sign in instead.');
    const passwordHash = await hashPassword(body.password);
    const userId = newId();
    await db.transaction(async (tx) => {
      await tx.insert(users).values({ id: userId, email: body.email, displayName: body.displayName ?? body.email.split('@')[0] ?? '', locale: body.locale ?? 'en' });
      await tx.insert(authIdentities).values({ id: newId(), userId, provider: 'password', subject: body.email, passwordHash });
    });
    return signedIn(c, userId, body.device, 201);
  })

  .post('/login', async (c) => {
    const body = loginBody.parse(await c.req.json());
    const { db, limiter } = c.var.deps;
    limiter.check(`login-ip:${clientIp(c)}`, 30, 15 * 60 * 1000);
    limiter.check(`login-email:${body.email}`, 10, 15 * 60 * 1000);
    const [identity] = await db.select().from(authIdentities).where(and(eq(authIdentities.provider, 'password'), eq(authIdentities.subject, body.email)));
    const ok = identity?.passwordHash ? await verifyPassword(identity.passwordHash, body.password) : (await verifyPassword(await dummyHash(), body.password), false);
    if (!identity || !ok) throw new ApiError(401, 'invalid_credentials', 'Email or password is incorrect.');
    await db.update(authIdentities).set({ lastUsedAt: new Date() }).where(eq(authIdentities.id, identity.id));
    return signedIn(c, identity.userId, body.device);
  })

  .post('/google', async (c) => {
    const body = googleBody.parse(await c.req.json());
    const { db, google, limiter } = c.var.deps;
    limiter.check(`google:${clientIp(c)}`, 30, 15 * 60 * 1000);
    const profile = await google(body.idToken);
    if (!profile) throw new ApiError(401, 'invalid_google_token', 'Google sign-in could not be verified. Please try again.');
    if (!profile.emailVerified) throw badRequest('google_email_unverified', 'This Google account has no verified email.');

    const userId = await userForGoogleProfile(db, profile, body.locale);
    return signedIn(c, userId, body.device);
  })

  .post('/refresh', async (c) => {
    const body = refreshBody.parse(await c.req.json());
    const { db, tokens, limiter } = c.var.deps;
    limiter.check(`refresh:${clientIp(c)}`, 120, 15 * 60 * 1000);
    const issued = await rotateSession(db, tokens, body.refreshToken, c.req.header('user-agent') ?? '');
    return c.json(issued);
  })

  .post('/logout', requireUser, async (c) => {
    await revokeSessionFamily(c.var.deps.db, c.var.user.sessionId, c.var.user.id);
    return c.body(null, 204);
  });
