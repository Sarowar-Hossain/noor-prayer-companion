import type { contentItems, users } from '../db/schema.js';

type Row = Record<string, unknown>;

/** Dates become ISO strings; everything else is passed through. */
export function plain<T extends Row>(row: T): Row {
  const out: Row = {};
  for (const [key, value] of Object.entries(row)) out[key] = value instanceof Date ? value.toISOString() : value;
  return out;
}

export function publicUser(user: typeof users.$inferSelect) {
  return {
    id: user.id, email: user.email, emailVerified: user.emailVerified, displayName: user.displayName, avatarUrl: user.avatarUrl,
    locale: user.locale, role: user.role, personalization: user.personalization, createdAt: user.createdAt.toISOString(),
  };
}

/** What a client sees of a content item (no editor ids). */
export function clientItem(item: typeof contentItems.$inferSelect, tagIds: string[] = []) {
  const { createdBy: _createdBy, updatedBy: _updatedBy, externalKey: _externalKey, ...rest } = item;
  return { ...plain(rest), tagIds };
}
