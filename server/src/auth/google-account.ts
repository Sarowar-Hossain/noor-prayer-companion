import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { authIdentities, sessions, users } from '../db/schema.js';
import { newId } from '../lib/ids.js';
import type { GoogleProfile } from './google.js';

/**
 * The Noor account for a verified Google profile: the one already linked to this
 * Google id, else the account with the same email (linked now), else a new one.
 */
export async function userForGoogleProfile(db: Db, profile: GoogleProfile, locale?: string): Promise<string> {
  const [identity] = await db.select().from(authIdentities).where(and(eq(authIdentities.provider, 'google'), eq(authIdentities.subject, profile.sub)));
  if (identity) {
    await db.update(authIdentities).set({ lastUsedAt: new Date() }).where(eq(authIdentities.id, identity.id));
    return identity.userId;
  }
  const [existing] = await db.select().from(users).where(sql`lower(${users.email}) = ${profile.email.toLowerCase()}`);
  const userId = existing?.id ?? newId();
  await db.transaction(async (tx) => {
    if (!existing) {
      await tx.insert(users).values({ id: userId, email: profile.email.toLowerCase(), emailVerified: true, displayName: profile.name, avatarUrl: profile.picture, locale: locale ?? 'en' });
    } else if (!existing.emailVerified) {
      // The password account never proved it owns this address, so it may have been
      // created by someone else ("pre-hijacking"). Google proves ownership: drop that
      // password and end its sessions before linking.
      await tx.update(users).set({ emailVerified: true }).where(eq(users.id, existing.id));
      await tx.delete(authIdentities).where(and(eq(authIdentities.userId, existing.id), eq(authIdentities.provider, 'password')));
      await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, existing.id), isNull(sessions.revokedAt)));
    }
    await tx.insert(authIdentities).values({ id: newId(), userId, provider: 'google', subject: profile.sub });
  });
  return userId;
}
