import { Hono } from 'hono';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Env } from '../context.js';
import { authIdentities, devices, interactionEvents, sessions, users } from '../db/schema.js';
import { badRequest, notFound } from '../lib/errors.js';
import { requireUser } from '../middleware.js';
import { revokeSessionFamily } from '../auth/sessions.js';
import { publicUser } from './serialize.js';

const patchBody = z.object({
  displayName: z.string().trim().min(1).max(80).optional(),
  locale: z.string().regex(/^[a-z]{2}(-[A-Za-z]{2})?$/).optional(),
  personalization: z.boolean().optional(),
});

export const meRoutes = new Hono<Env>()
  .use(requireUser)
  .get('/', async (c) => {
    const { db } = c.var.deps;
    const [user] = await db.select().from(users).where(eq(users.id, c.var.user.id));
    const providers = await db.select({ provider: authIdentities.provider }).from(authIdentities).where(eq(authIdentities.userId, c.var.user.id));
    return c.json({ user: publicUser(user!), providers: [...new Set(providers.map((p) => p.provider))] });
  })
  .patch('/', async (c) => {
    const body = patchBody.parse(await c.req.json());
    const { db } = c.var.deps;
    const [user] = await db.update(users).set(body).where(eq(users.id, c.var.user.id)).returning();
    // Turning personalization off also forgets what was recorded.
    if (body.personalization === false) await db.delete(interactionEvents).where(eq(interactionEvents.userId, c.var.user.id));
    return c.json({ user: publicUser(user!) });
  })
  .get('/sessions', async (c) => {
    const rows = await c.var.deps.db.select({
      id: sessions.id, familyId: sessions.familyId, createdAt: sessions.createdAt, lastUsedAt: sessions.lastUsedAt, userAgent: sessions.userAgent,
      device: { id: devices.id, platform: devices.platform, name: devices.name, appVersion: devices.appVersion },
    }).from(sessions).leftJoin(devices, eq(devices.id, sessions.deviceId))
      .where(and(eq(sessions.userId, c.var.user.id), isNull(sessions.revokedAt))).orderBy(desc(sessions.lastUsedAt));
    return c.json({ sessions: rows.map((r) => ({ ...r, current: r.id === c.var.user.sessionId, createdAt: r.createdAt.toISOString(), lastUsedAt: r.lastUsedAt.toISOString() })) });
  })
  .delete('/sessions/:id', async (c) => {
    if (!(await revokeSessionFamily(c.var.deps.db, c.req.param('id'), c.var.user.id))) throw notFound('No such session.');
    return c.body(null, 204);
  })
  /** Deletes the account and everything stored for it (cascades). */
  .delete('/', async (c) => {
    const body = z.object({ confirm: z.string() }).parse(await c.req.json());
    if (body.confirm !== 'DELETE') throw badRequest('confirm_required', 'Send {"confirm":"DELETE"} to delete the account.');
    await c.var.deps.db.delete(users).where(eq(users.id, c.var.user.id));
    return c.body(null, 204);
  });
