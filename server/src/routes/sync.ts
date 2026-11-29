// Delta sync. See docs/adr/0004-backend-and-database.md ("Sync").
//
// Pull: every row the user may see with version > `since`, oldest first, across
// all synced tables, at most `limit` rows. Official library rows that are no longer
// published come back as tombstones so the client drops them.
//
// Push: the user's own rows only (custom messages, item states, settings,
// reminders). Each change carries the `baseVersion` the client last saw; if the
// server row has moved on since, the change is not applied and the server copy is
// returned as a conflict for the client to merge.
import { Hono } from 'hono';
import { and, asc, eq, gt, inArray, isNull, or } from 'drizzle-orm';
import { z } from 'zod';
import type { Env } from '../context.js';
import type { Db } from '../db/client.js';
import {
  collectionItems, collections, contentItems, contentItemTags, contentTranslations, reminders, sources, tags, userItemStates, userSettings,
} from '../db/schema.js';
import { requireUser } from '../middleware.js';
import { clientItem, plain } from './serialize.js';

export type SyncTable = 'sources' | 'content_items' | 'content_translations' | 'tags' | 'collections' | 'user_item_states' | 'user_settings' | 'reminders';

interface Change { table: SyncTable; version: number; deleted: boolean; row: Record<string, unknown> }

const pullQuery = z.object({
  since: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
});

async function tagIdsFor(db: Db, itemIds: string[]) {
  const map = new Map<string, string[]>();
  if (itemIds.length === 0) return map;
  const rows = await db.select().from(contentItemTags).where(inArray(contentItemTags.itemId, itemIds));
  for (const row of rows) map.set(row.itemId, [...(map.get(row.itemId) ?? []), row.tagId]);
  return map;
}

async function itemIdsFor(db: Db, collectionIds: string[]) {
  const map = new Map<string, string[]>();
  if (collectionIds.length === 0) return map;
  const rows = await db.select().from(collectionItems).where(inArray(collectionItems.collectionId, collectionIds)).orderBy(asc(collectionItems.position));
  for (const row of rows) map.set(row.collectionId, [...(map.get(row.collectionId) ?? []), row.itemId]);
  return map;
}

const tomb = (table: SyncTable, version: number, key: Record<string, unknown>): Change => ({ table, version, deleted: true, row: key });

export async function pullChanges(db: Db, userId: string, since: number, limit: number) {
  const take = limit + 1;
  const [src, items, translations, tagRows, cols, states, settings, rems] = await Promise.all([
    db.select().from(sources).where(gt(sources.version, since)).orderBy(asc(sources.version)).limit(take),
    db.select().from(contentItems)
      .where(and(gt(contentItems.version, since), or(isNull(contentItems.ownerUserId), eq(contentItems.ownerUserId, userId))))
      .orderBy(asc(contentItems.version)).limit(take),
    db.select({ t: contentTranslations, parentStatus: contentItems.status, parentDeleted: contentItems.deletedAt, owner: contentItems.ownerUserId })
      .from(contentTranslations).innerJoin(contentItems, eq(contentItems.id, contentTranslations.itemId))
      .where(and(gt(contentTranslations.version, since), or(isNull(contentItems.ownerUserId), eq(contentItems.ownerUserId, userId))))
      .orderBy(asc(contentTranslations.version)).limit(take),
    db.select().from(tags).where(gt(tags.version, since)).orderBy(asc(tags.version)).limit(take),
    db.select().from(collections)
      .where(and(gt(collections.version, since), or(isNull(collections.ownerUserId), eq(collections.ownerUserId, userId))))
      .orderBy(asc(collections.version)).limit(take),
    db.select().from(userItemStates).where(and(eq(userItemStates.userId, userId), gt(userItemStates.version, since))).orderBy(asc(userItemStates.version)).limit(take),
    db.select().from(userSettings).where(and(eq(userSettings.userId, userId), gt(userSettings.version, since))).orderBy(asc(userSettings.version)).limit(take),
    db.select().from(reminders).where(and(eq(reminders.userId, userId), gt(reminders.version, since))).orderBy(asc(reminders.version)).limit(take),
  ]);

  const tagMap = await tagIdsFor(db, items.map((i) => i.id));
  const colMap = await itemIdsFor(db, cols.map((c) => c.id));
  const changes: Change[] = [];
  for (const s of src) changes.push(s.deletedAt ? tomb('sources', s.version, { id: s.id }) : { table: 'sources', version: s.version, deleted: false, row: plain(s) });
  for (const i of items) {
    const visible = !i.deletedAt && (i.ownerUserId !== null || i.status === 'published');
    changes.push(visible ? { table: 'content_items', version: i.version, deleted: false, row: clientItem(i, tagMap.get(i.id)) } : tomb('content_items', i.version, { id: i.id }));
  }
  for (const { t, parentStatus, parentDeleted, owner } of translations) {
    const visible = !t.deletedAt && !parentDeleted && (owner !== null || parentStatus === 'published');
    changes.push(visible ? { table: 'content_translations', version: t.version, deleted: false, row: plain(t) } : tomb('content_translations', t.version, { id: t.id }));
  }
  for (const t of tagRows) changes.push(t.deletedAt ? tomb('tags', t.version, { id: t.id }) : { table: 'tags', version: t.version, deleted: false, row: plain(t) });
  for (const c of cols) {
    const visible = !c.deletedAt && (c.ownerUserId !== null || c.published);
    changes.push(visible ? { table: 'collections', version: c.version, deleted: false, row: { ...plain(c), itemIds: colMap.get(c.id) ?? [] } } : tomb('collections', c.version, { id: c.id }));
  }
  for (const s of states) {
    const { userId: _u, ...row } = s;
    changes.push(s.deletedAt ? tomb('user_item_states', s.version, { itemId: s.itemId }) : { table: 'user_item_states', version: s.version, deleted: false, row: plain(row) });
  }
  for (const s of settings) {
    const { userId: _u, ...row } = s;
    changes.push(s.deletedAt ? tomb('user_settings', s.version, { namespace: s.namespace }) : { table: 'user_settings', version: s.version, deleted: false, row: plain(row) });
  }
  for (const r of rems) {
    const { userId: _u, ...row } = r;
    changes.push(r.deletedAt ? tomb('reminders', r.version, { id: r.id }) : { table: 'reminders', version: r.version, deleted: false, row: plain(row) });
  }

  changes.sort((a, b) => a.version - b.version);
  const page = changes.slice(0, limit);
  const hasMore = changes.length > limit;
  const next = page.length > 0 ? page[page.length - 1]!.version : since;
  return { changes: page, next, hasMore };
}

// ---------------------------------------------------------------- push

const iso = z.string().datetime({ offset: true });
const base = { baseVersion: z.number().int().min(0).default(0) };
const jsonObject = z.record(z.string(), z.unknown()).refine((value) => JSON.stringify(value).length <= 64 * 1024, 'Too large (64 KB max)');

const pushChange = z.discriminatedUnion('table', [
  z.object({
    table: z.literal('content_items'), ...base,
    row: z.object({
      id: z.string().uuid(),
      type: z.literal('custom'),
      originalText: z.string().trim().min(1).max(500),
      originalLang: z.string().min(2).max(10).default('und'),
      metadata: jsonObject.default({}),
      deletedAt: iso.nullable().optional(),
    }),
  }),
  z.object({
    table: z.literal('user_item_states'), ...base,
    row: z.object({
      itemId: z.string().uuid(),
      favorite: z.boolean().default(false),
      hidden: z.boolean().default(false),
      inRotation: z.boolean().default(true),
      position: z.number().int().min(0).max(1_000_000).default(0),
      deletedAt: iso.nullable().optional(),
    }),
  }),
  z.object({
    table: z.literal('user_settings'), ...base,
    row: z.object({ namespace: z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,39}$/), data: jsonObject, deletedAt: iso.nullable().optional() }),
  }),
  z.object({
    table: z.literal('reminders'), ...base,
    row: z.object({
      id: z.string().uuid(),
      kind: z.enum(['prayer', 'content', 'custom']),
      title: z.string().max(200).default(''),
      itemId: z.string().uuid().nullable().default(null),
      schedule: jsonObject.default({}),
      timezone: z.string().min(1).max(64).default('UTC'),
      enabled: z.boolean().default(true),
      deletedAt: iso.nullable().optional(),
    }),
  }),
]);

const pushBody = z.object({ changes: z.array(pushChange).max(500) });
type PushChange = z.infer<typeof pushChange>;

interface PushResult {
  applied: { table: string; key: string; version: number }[];
  conflicts: { table: string; key: string; server: Record<string, unknown> }[];
  rejected: { table: string; key: string; reason: string }[];
}

const when = (value: string | null | undefined) => (value ? new Date(value) : null);

/** Items a user may reference: published library items and their own. */
async function visibleItemIds(db: Db, userId: string, ids: string[]) {
  if (ids.length === 0) return new Set<string>();
  const rows = await db.select({ id: contentItems.id }).from(contentItems).where(and(
    inArray(contentItems.id, ids), isNull(contentItems.deletedAt),
    or(and(isNull(contentItems.ownerUserId), eq(contentItems.status, 'published')), eq(contentItems.ownerUserId, userId)),
  ));
  return new Set(rows.map((r) => r.id));
}

export async function pushChanges(db: Db, userId: string, changes: PushChange[]): Promise<PushResult> {
  const result: PushResult = { applied: [], conflicts: [], rejected: [] };
  const referenced = changes.flatMap((c) => (c.table === 'user_item_states' ? [c.row.itemId] : c.table === 'reminders' && c.row.itemId ? [c.row.itemId] : []));
  // Items created in this same push are visible once inserted; check after custom items are applied.
  const ordered = [...changes].sort((a, b) => Number(b.table === 'content_items') - Number(a.table === 'content_items'));
  let visible: Set<string> | null = null;

  for (const change of ordered) {
    if (change.table !== 'content_items' && visible === null) visible = await visibleItemIds(db, userId, referenced);
    await db.transaction(async (tx) => {
      switch (change.table) {
        case 'content_items': {
          const { row } = change;
          const [current] = await tx.select().from(contentItems).where(eq(contentItems.id, row.id)).for('update');
          if (current && current.ownerUserId !== userId) { result.rejected.push({ table: change.table, key: row.id, reason: 'not_yours' }); return; }
          if (current && current.version > change.baseVersion) { result.conflicts.push({ table: change.table, key: row.id, server: clientItem(current) }); return; }
          const values = { type: 'custom' as const, originalText: row.originalText, originalLang: row.originalLang, metadata: row.metadata, deletedAt: when(row.deletedAt) };
          const [saved] = current
            ? await tx.update(contentItems).set(values).where(eq(contentItems.id, row.id)).returning({ version: contentItems.version })
            : await tx.insert(contentItems).values({ id: row.id, ownerUserId: userId, status: 'published', verification: 'unverified', ...values }).returning({ version: contentItems.version });
          result.applied.push({ table: change.table, key: row.id, version: saved!.version });
          return;
        }
        case 'user_item_states': {
          const { row } = change;
          const [current] = await tx.select().from(userItemStates).where(and(eq(userItemStates.userId, userId), eq(userItemStates.itemId, row.itemId))).for('update');
          if (current && current.version > change.baseVersion) { const { userId: _u, ...server } = current; result.conflicts.push({ table: change.table, key: row.itemId, server: plain(server) }); return; }
          if (!current && !(visible?.has(row.itemId) || (await visibleItemIds(tx as unknown as Db, userId, [row.itemId])).has(row.itemId))) {
            result.rejected.push({ table: change.table, key: row.itemId, reason: 'unknown_item' }); return;
          }
          const values = { favorite: row.favorite, hidden: row.hidden, inRotation: row.inRotation, position: row.position, deletedAt: when(row.deletedAt) };
          const [saved] = current
            ? await tx.update(userItemStates).set(values).where(and(eq(userItemStates.userId, userId), eq(userItemStates.itemId, row.itemId))).returning({ version: userItemStates.version })
            : await tx.insert(userItemStates).values({ userId, itemId: row.itemId, ...values }).returning({ version: userItemStates.version });
          result.applied.push({ table: change.table, key: row.itemId, version: saved!.version });
          return;
        }
        case 'user_settings': {
          const { row } = change;
          const [current] = await tx.select().from(userSettings).where(and(eq(userSettings.userId, userId), eq(userSettings.namespace, row.namespace))).for('update');
          if (current && current.version > change.baseVersion) { const { userId: _u, ...server } = current; result.conflicts.push({ table: change.table, key: row.namespace, server: plain(server) }); return; }
          const values = { data: row.data, deletedAt: when(row.deletedAt) };
          const [saved] = current
            ? await tx.update(userSettings).set(values).where(and(eq(userSettings.userId, userId), eq(userSettings.namespace, row.namespace))).returning({ version: userSettings.version })
            : await tx.insert(userSettings).values({ userId, namespace: row.namespace, ...values }).returning({ version: userSettings.version });
          result.applied.push({ table: change.table, key: row.namespace, version: saved!.version });
          return;
        }
        case 'reminders': {
          const { row } = change;
          const [current] = await tx.select().from(reminders).where(eq(reminders.id, row.id)).for('update');
          if (current && current.userId !== userId) { result.rejected.push({ table: change.table, key: row.id, reason: 'not_yours' }); return; }
          if (current && current.version > change.baseVersion) { const { userId: _u, ...server } = current; result.conflicts.push({ table: change.table, key: row.id, server: plain(server) }); return; }
          if (row.itemId && !(visible?.has(row.itemId) || (await visibleItemIds(tx as unknown as Db, userId, [row.itemId])).has(row.itemId))) {
            result.rejected.push({ table: change.table, key: row.id, reason: 'unknown_item' }); return;
          }
          const values = { kind: row.kind, title: row.title, itemId: row.itemId, schedule: row.schedule, timezone: row.timezone, enabled: row.enabled, deletedAt: when(row.deletedAt) };
          const [saved] = current
            ? await tx.update(reminders).set(values).where(eq(reminders.id, row.id)).returning({ version: reminders.version })
            : await tx.insert(reminders).values({ id: row.id, userId, ...values }).returning({ version: reminders.version });
          result.applied.push({ table: change.table, key: row.id, version: saved!.version });
          return;
        }
      }
    });
  }
  return result;
}

export const syncRoutes = new Hono<Env>()
  .use(requireUser)
  .get('/', async (c) => {
    const { since, limit } = pullQuery.parse(c.req.query());
    return c.json(await pullChanges(c.var.deps.db, c.var.user.id, since, limit));
  })
  .post('/', async (c) => {
    const { changes } = pushBody.parse(await c.req.json());
    return c.json(await pushChanges(c.var.deps.db, c.var.user.id, changes));
  });

