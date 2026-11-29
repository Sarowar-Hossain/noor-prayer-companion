import { Hono } from 'hono';
import { z } from 'zod';
import type { Env } from '../context.js';
import { inArray } from 'drizzle-orm';
import { contentItems, interactionEvents } from '../db/schema.js';
import { requireUser } from '../middleware.js';

const event = z.object({
  itemId: z.string().uuid().nullable().default(null),
  event: z.enum(['shown', 'clicked', 'favorited', 'unfavorited', 'hidden', 'skipped', 'copied', 'snoozed']),
  surface: z.enum(['taskbar', 'card', 'app', 'mobile', 'notification']),
  localHour: z.number().int().min(0).max(23).nullable().default(null),
  occurredAt: z.string().datetime({ offset: true }),
  deviceId: z.string().uuid().nullable().default(null),
  context: z.record(z.string(), z.union([z.string().max(100), z.number(), z.boolean()])).default({}),
});

/** Learning signal for smarter ordering. Stored only when the user opted in; otherwise accepted and dropped. */
export const eventRoutes = new Hono<Env>()
  .use(requireUser)
  .post('/', async (c) => {
    const { events } = z.object({ events: z.array(event).max(200) }).parse(await c.req.json());
    if (!c.var.user.personalization || events.length === 0) return c.json({ stored: 0 }, 202);
    const now = Date.now();
    const rows = events
      // Ignore timestamps from the future or older than 30 days (bad clocks, replays).
      .filter((e) => { const t = Date.parse(e.occurredAt); return t <= now + 5 * 60_000 && t >= now - 30 * 86_400_000; })
      .map((e) => ({ userId: c.var.user.id, deviceId: e.deviceId, itemId: e.itemId, event: e.event, surface: e.surface, localHour: e.localHour, context: e.context, occurredAt: new Date(e.occurredAt) }));
    if (rows.length > 0) {
      // Unknown item ids (deleted meanwhile) are stored as null instead of failing the batch.
      const ids = [...new Set(rows.map((r) => r.itemId).filter((id): id is string => Boolean(id)))];
      const known = new Set(ids.length ? (await c.var.deps.db.select({ id: contentItems.id }).from(contentItems).where(inArray(contentItems.id, ids))).map((r) => r.id) : []);
      await c.var.deps.db.insert(interactionEvents).values(rows.map((r) => ({ ...r, itemId: r.itemId && known.has(r.itemId) ? r.itemId : null })));
    }
    return c.json({ stored: rows.length }, 202);
  });
