// Read-only browsing of the official library (published items only).
import { Hono } from 'hono';
import { and, asc, desc, eq, exists, ilike, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Env } from '../context.js';
import type { Db } from '../db/client.js';
import { collectionItems, collections, CONTENT_TYPES, contentItems, contentItemTags, contentTranslations, sources, tags } from '../db/schema.js';
import { notFound } from '../lib/errors.js';
import { requireUser } from '../middleware.js';
import { clientItem, plain } from './serialize.js';

const listQuery = z.object({
  type: z.enum(CONTENT_TYPES).optional(),
  tag: z.string().max(60).optional(),
  q: z.string().trim().max(100).optional(),
  /** Id of the last item of the previous page (newest first). */
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

const published = and(isNull(contentItems.ownerUserId), eq(contentItems.status, 'published'), isNull(contentItems.deletedAt));

/** Items with their translations, tag ids and source, in the given order. */
export async function expandItems(db: Db, items: (typeof contentItems.$inferSelect)[]) {
  const ids = items.map((i) => i.id);
  if (ids.length === 0) return [];
  const [translations, itemTags, srcs] = await Promise.all([
    db.select().from(contentTranslations).where(and(inArray(contentTranslations.itemId, ids), isNull(contentTranslations.deletedAt))),
    db.select().from(contentItemTags).where(inArray(contentItemTags.itemId, ids)),
    db.select().from(sources).where(inArray(sources.id, items.map((i) => i.sourceId).filter((id): id is string => Boolean(id)))),
  ]);
  return items.map((item) => ({
    ...clientItem(item, itemTags.filter((t) => t.itemId === item.id).map((t) => t.tagId)),
    translations: translations.filter((t) => t.itemId === item.id).map((t) => ({ lang: t.lang, text: t.text, translator: t.translator, verification: t.verification })),
    source: (() => { const s = srcs.find((x) => x.id === item.sourceId); return s ? { id: s.id, kind: s.kind, title: s.title, url: s.url, notice: s.notice } : null; })(),
  }));
}

export const libraryRoutes = new Hono<Env>()
  .use(requireUser)
  .get('/items', async (c) => {
    const query = listQuery.parse(c.req.query());
    const { db } = c.var.deps;
    const filters = [published];
    if (query.type) filters.push(eq(contentItems.type, query.type));
    if (query.cursor) filters.push(lt(contentItems.id, query.cursor));
    if (query.tag) {
      filters.push(exists(db.select({ one: sql`1` }).from(contentItemTags).innerJoin(tags, eq(tags.id, contentItemTags.tagId))
        .where(and(eq(contentItemTags.itemId, contentItems.id), eq(tags.slug, query.tag)))));
    }
    if (query.q) {
      const pattern = `%${query.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      filters.push(or(
        ilike(contentItems.originalText, pattern), ilike(contentItems.reference, pattern), ilike(contentItems.attribution, pattern),
        exists(db.select({ one: sql`1` }).from(contentTranslations).where(and(eq(contentTranslations.itemId, contentItems.id), ilike(contentTranslations.text, pattern)))),
      )!);
    }
    const rows = await db.select().from(contentItems).where(and(...filters)).orderBy(desc(contentItems.id)).limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    return c.json({ items: await expandItems(db, page), nextCursor: rows.length > query.limit ? page[page.length - 1]!.id : null });
  })
  .get('/items/:id', async (c) => {
    const id = z.string().uuid().parse(c.req.param('id'));
    const { db } = c.var.deps;
    const [item] = await db.select().from(contentItems).where(and(eq(contentItems.id, id), published));
    if (!item) throw notFound('This item is not in the library.');
    const [expanded] = await expandItems(db, [item]);
    return c.json(expanded);
  })
  .get('/tags', async (c) => {
    const rows = await c.var.deps.db.select().from(tags).where(isNull(tags.deletedAt)).orderBy(asc(tags.kind), asc(tags.slug));
    return c.json({ tags: rows.map(plain) });
  })
  .get('/collections', async (c) => {
    const rows = await c.var.deps.db.select().from(collections)
      .where(and(isNull(collections.ownerUserId), eq(collections.published, true), isNull(collections.deletedAt))).orderBy(asc(collections.sort), asc(collections.slug));
    return c.json({ collections: rows.map(plain) });
  })
  .get('/collections/:slug', async (c) => {
    const { db } = c.var.deps;
    const [collection] = await db.select().from(collections)
      .where(and(eq(collections.slug, c.req.param('slug')), isNull(collections.ownerUserId), eq(collections.published, true), isNull(collections.deletedAt)));
    if (!collection) throw notFound('No such collection.');
    const rows = await db.select({ item: contentItems }).from(collectionItems).innerJoin(contentItems, eq(contentItems.id, collectionItems.itemId))
      .where(and(eq(collectionItems.collectionId, collection.id), published)).orderBy(asc(collectionItems.position));
    return c.json({ collection: plain(collection), items: await expandItems(db, rows.map((r) => r.item)) });
  });
