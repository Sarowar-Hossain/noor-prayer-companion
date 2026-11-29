import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { devices, sessions, users } from '../db/schema.js';
import { unauthorized } from '../lib/errors.js';
import { newId, randomToken, sha256 } from '../lib/ids.js';
import { ACCESS_TTL_SECONDS, REFRESH_TTL_MS, type AccessTokens } from './tokens.js';

export interface DeviceInfo {
  id?: string | undefined;
  platform: string;
  name?: string | undefined;
  appVersion?: string | undefined;
}

export interface IssuedTokens {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  sessionId: string;
  deviceId: string | null;
}

/** Registers (or refreshes) the device row; a device id from another user is never reused. */
export async function upsertDevice(db: Db, userId: string, device: DeviceInfo | undefined): Promise<string | null> {
  if (!device) return null;
  const now = new Date();
  if (device.id) {
    const [existing] = await db.select({ userId: devices.userId }).from(devices).where(eq(devices.id, device.id));
    if (existing && existing.userId === userId) {
      await db.update(devices).set({ platform: device.platform, name: device.name ?? '', appVersion: device.appVersion ?? '', lastSeenAt: now }).where(eq(devices.id, device.id));
      return device.id;
    }
    if (!existing) {
      await db.insert(devices).values({ id: device.id, userId, platform: device.platform, name: device.name ?? '', appVersion: device.appVersion ?? '' });
      return device.id;
    }
  }
  const id = newId();
  await db.insert(devices).values({ id, userId, platform: device.platform, name: device.name ?? '', appVersion: device.appVersion ?? '' });
  return id;
}

export async function issueSession(
  db: Db, tokens: AccessTokens,
  input: { userId: string; role: string; deviceId: string | null; userAgent: string; familyId?: string },
): Promise<IssuedTokens> {
  const refreshToken = randomToken();
  const sessionId = newId();
  await db.insert(sessions).values({
    id: sessionId, userId: input.userId, deviceId: input.deviceId, familyId: input.familyId ?? sessionId,
    refreshHash: sha256(refreshToken), userAgent: input.userAgent.slice(0, 300), expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
  });
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, input.userId));
  const accessToken = await tokens.sign({ userId: input.userId, sessionId, role: input.role });
  return { accessToken, accessTokenExpiresIn: ACCESS_TTL_SECONDS, refreshToken, sessionId, deviceId: input.deviceId };
}

/**
 * Exchanges a refresh token for a new pair. Each token works once: presenting a
 * token that was already rotated revokes every session of that login (someone
 * else holds a copy).
 */
export async function rotateSession(db: Db, tokens: AccessTokens, refreshToken: string, userAgent: string): Promise<IssuedTokens> {
  const hash = sha256(refreshToken);
  // The theft response must survive the rejection, so it is committed before throwing.
  const outcome = await db.transaction(async (tx): Promise<IssuedTokens | 'reused' | 'invalid'> => {
    const [row] = await tx.select().from(sessions).where(eq(sessions.refreshHash, hash)).for('update');
    if (!row) return 'invalid';
    if (row.replacedBy) {
      await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.familyId, row.familyId), isNull(sessions.revokedAt)));
      return 'reused';
    }
    if (row.revokedAt) return 'invalid';
    if (row.expiresAt.getTime() <= Date.now()) return 'invalid';
    const [user] = await tx.select({ id: users.id, role: users.role, status: users.status, deletedAt: users.deletedAt }).from(users).where(eq(users.id, row.userId));
    if (!user || user.status !== 'active' || user.deletedAt) return 'invalid';

    const next = randomToken();
    const nextId = newId();
    await tx.insert(sessions).values({
      id: nextId, userId: row.userId, deviceId: row.deviceId, familyId: row.familyId, refreshHash: sha256(next),
      userAgent: userAgent.slice(0, 300), expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
    });
    await tx.update(sessions).set({ replacedBy: nextId, revokedAt: new Date(), lastUsedAt: new Date() }).where(eq(sessions.id, row.id));
    if (row.deviceId) await tx.update(devices).set({ lastSeenAt: new Date() }).where(eq(devices.id, row.deviceId));
    const accessToken = await tokens.sign({ userId: row.userId, sessionId: nextId, role: user.role });
    return { accessToken, accessTokenExpiresIn: ACCESS_TTL_SECONDS, refreshToken: next, sessionId: nextId, deviceId: row.deviceId };
  });
  if (typeof outcome === 'string') throw unauthorized('Session expired. Please sign in again.');
  return outcome;
}

/** Revokes the whole login (all rotations) that `sessionId` belongs to. */
export async function revokeSessionFamily(db: Db, sessionId: string, userId: string) {
  const [row] = await db.select({ familyId: sessions.familyId }).from(sessions).where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)));
  if (!row) return false;
  await db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.familyId, row.familyId), isNull(sessions.revokedAt)));
  return true;
}

/** Is the session behind an access token still alive? (Logout and theft detection end access at once.) */
export async function sessionActive(db: Db, sessionId: string): Promise<boolean> {
  const [row] = await db.select({ revokedAt: sessions.revokedAt, replacedBy: sessions.replacedBy, expiresAt: sessions.expiresAt, familyId: sessions.familyId }).from(sessions).where(eq(sessions.id, sessionId));
  if (!row || row.expiresAt.getTime() <= Date.now()) return false;
  if (!row.revokedAt) return true;
  // A rotated (replaced) session's access token stays valid until it expires, unless the family was revoked.
  if (!row.replacedBy) return false;
  const [alive] = await db.select({ id: sessions.id }).from(sessions).where(and(eq(sessions.familyId, row.familyId), isNull(sessions.revokedAt))).limit(1);
  return Boolean(alive);
}
