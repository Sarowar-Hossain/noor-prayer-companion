// Who may use the admin panel, and the panel's cookie session.
import { setCookie } from 'hono/cookie';
import type { Config } from '../config.js';
import type { Ctx } from '../context.js';
import { sessions } from '../db/schema.js';
import { newId, randomToken, sha256 } from '../lib/ids.js';

export const ADMIN_COOKIE = 'noor_admin';
/** Ties a Google admin sign-in to the browser that started it (login CSRF defence). */
export const ADMIN_OAUTH_COOKIE = 'noor_admin_oauth';
export const ADMIN_TTL_MS = 12 * 60 * 60 * 1000;
/** Admin cookies are stored under a different hash than API refresh tokens, so one can never be used as the other. */
export const adminHash = (token: string) => sha256(`admin-panel:${token}`);

interface PanelUser { email: string; role: string; status: string; deletedAt: Date | null }

/**
 * With ADMIN_EMAILS set (production), only those addresses, with the admin role,
 * may use the panel; every other account is refused whatever its role. Without it
 * (development), editors and admins may.
 */
export function canUseAdminPanel(user: PanelUser, config: Pick<Config, 'ADMIN_EMAILS'>): boolean {
  if (user.status !== 'active' || user.deletedAt) return false;
  if (config.ADMIN_EMAILS.length > 0) return user.role === 'admin' && config.ADMIN_EMAILS.includes(user.email.toLowerCase());
  return user.role === 'editor' || user.role === 'admin';
}

export const isAllowlistedAdmin = (email: string, config: Pick<Config, 'ADMIN_EMAILS'>) => config.ADMIN_EMAILS.includes(email.toLowerCase());

/** Creates a 12-hour panel session and sets its cookie (path /admin, httpOnly, SameSite=Strict). */
export async function startAdminSession(c: Ctx, userId: string) {
  const { db, config } = c.var.deps;
  const token = randomToken();
  const id = newId();
  await db.insert(sessions).values({ id, userId, familyId: id, refreshHash: adminHash(token), userAgent: 'noor-admin-panel', expiresAt: new Date(Date.now() + ADMIN_TTL_MS) });
  setCookie(c, ADMIN_COOKIE, token, { path: '/admin', httpOnly: true, sameSite: 'Strict', secure: config.PUBLIC_URL.startsWith('https://'), maxAge: ADMIN_TTL_MS / 1000 });
}
