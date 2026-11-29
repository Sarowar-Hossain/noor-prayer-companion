import { createMiddleware } from 'hono/factory';
import { eq } from 'drizzle-orm';
import { users } from './db/schema.js';
import { sessionActive } from './auth/sessions.js';
import { forbidden, unauthorized } from './lib/errors.js';
import type { Env } from './context.js';

/** Requires a valid access token for a live session of an active account. */
export const requireUser = createMiddleware<Env>(async (c, next) => {
  const header = c.req.header('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) throw unauthorized();
  const { db, tokens } = c.var.deps;
  const claims = await tokens.verify(token);
  if (!claims) throw unauthorized('Session expired. Please sign in again.');
  if (!(await sessionActive(db, claims.sessionId))) throw unauthorized('Session expired. Please sign in again.');
  const [user] = await db.select({ id: users.id, role: users.role, status: users.status, deletedAt: users.deletedAt, personalization: users.personalization }).from(users).where(eq(users.id, claims.userId));
  if (!user || user.deletedAt || user.status !== 'active') throw unauthorized('This account is not active.');
  c.set('user', { id: user.id, role: user.role, sessionId: claims.sessionId, personalization: user.personalization });
  await next();
});

export const requireRole = (...roles: string[]) => createMiddleware<Env>(async (c, next) => {
  if (!roles.includes(c.var.user.role)) throw forbidden();
  await next();
});
