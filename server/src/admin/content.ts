// Editor operations on the official library, shared by the admin panel (and,
// later, an admin API). Every change bumps the item's version so clients sync it.
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { CONTENT_TYPES, contentItems, contentItemTags, contentTranslations, SCRIPTURE_TYPES, sources } from '../db/schema.js';
import { badRequest } from '../lib/errors.js';
import { newId } from '../lib/ids.js';

export const ADMIN_LANGS = ['bn', 'en'] as const;

export const itemInput = z.object({
  type: z.enum(CONTENT_TYPES).refine((t) => t !== 'custom', 'Custom messages belong to users'),
  status: z.enum(['draft', 'published', 'archived']),
  verification: z.enum(['unverified', 'verified']),
  sourceId: z.string().uuid().nullable(),
  reference: z.string().trim().max(200),
  originalText: z.string().trim().min(1, 'Text is required').max(2000),
  originalLang: z.string().trim().min(2).max(10),
  attribution: z.string().trim().max(200),
  grade: z.string().trim().max(100),
  tagIds: z.array(z.string().uuid()).max(30),
  translations: z.array(z.object({
    lang: z.string().min(2).max(10), text: z.string().trim().max(2000), translator: z.string().trim().max(200),
    /** Apps show an ayah/hadith translation only when it is verified. */
    verification: z.enum(['unverified', 'verified']).default('unverified'),
  })),
});
export type ItemInput = z.infer<typeof itemInput>;

/** The rule from ADR 0003/0004: ayat and hadith are only published verified and sourced. */
export function publishProblems(input: Pick<ItemInput, 'type' | 'status' | 'verification' | 'sourceId' | 'reference'>): string[] {
  if (input.status !== 'published' || !SCRIPTURE_TYPES.includes(input.type)) return [];
  const problems: string[] = [];
  if (input.verification !== 'verified') problems.push('An ayah or hadith can only be published after it is verified.');
  if (!input.sourceId) problems.push('An ayah or hadith needs a source.');
  if (!input.reference) problems.push('An ayah or hadith needs a reference (e.g. "Quran 94:5").');
  return problems;
}

export async function saveItem(db: Db, id: string | null, input: ItemInput, actorId: string): Promise<string> {
  const problems = publishProblems(input);
  if (problems.length) throw badRequest('cannot_publish', problems.join(' '));
  if (input.sourceId) {
    const [source] = await db.select({ id: sources.id }).from(sources).where(eq(sources.id, input.sourceId));
    if (!source) throw badRequest('unknown_source', 'That source does not exist.');
  }
  return db.transaction(async (tx) => {
    const itemId = id ?? newId();
    const values = {
      type: input.type, status: input.status, verification: input.verification, sourceId: input.sourceId, reference: input.reference,
      originalText: input.originalText, originalLang: input.originalLang, attribution: input.attribution, grade: input.grade, updatedBy: actorId,
    };
    if (id) {
      const [current] = await tx.select({ publishedAt: contentItems.publishedAt, owner: contentItems.ownerUserId }).from(contentItems).where(eq(contentItems.id, id)).for('update');
      if (!current || current.owner) throw badRequest('unknown_item', 'That item does not exist.');
      await tx.update(contentItems).set({ ...values, publishedAt: current.publishedAt ?? (input.status === 'published' ? new Date() : null) }).where(eq(contentItems.id, id));
    } else {
      await tx.insert(contentItems).values({ id: itemId, ...values, createdBy: actorId, publishedAt: input.status === 'published' ? new Date() : null });
    }

    await tx.delete(contentItemTags).where(eq(contentItemTags.itemId, itemId));
    if (input.tagIds.length) await tx.insert(contentItemTags).values([...new Set(input.tagIds)].map((tagId) => ({ itemId, tagId })));

    const existing = await tx.select().from(contentTranslations).where(eq(contentTranslations.itemId, itemId));
    for (const translation of input.translations) {
      const current = existing.find((t) => t.lang === translation.lang);
      if (!translation.text) {
        if (current && !current.deletedAt) await tx.update(contentTranslations).set({ deletedAt: new Date() }).where(eq(contentTranslations.id, current.id));
        continue;
      }
      if (current) {
        if (current.text !== translation.text || current.translator !== translation.translator || current.verification !== translation.verification || current.deletedAt) {
          await tx.update(contentTranslations).set({ text: translation.text, translator: translation.translator, verification: translation.verification, deletedAt: null }).where(eq(contentTranslations.id, current.id));
        }
      } else {
        await tx.insert(contentTranslations).values({ id: newId(), itemId, lang: translation.lang, text: translation.text, translator: translation.translator, verification: translation.verification });
      }
    }
    return itemId;
  });
}

/** Soft delete: clients receive a tombstone. */
export async function deleteItems(db: Db, ids: string[]) {
  if (ids.length === 0) return;
  await db.update(contentItems).set({ deletedAt: new Date() }).where(and(inArray(contentItems.id, ids), isNull(contentItems.ownerUserId)));
}
