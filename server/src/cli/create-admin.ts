// Creates (or promotes) an admin account for the admin panel.
//   npm run admin:create -- you@example.com
// The password comes from NOOR_ADMIN_PASSWORD; if unset, a strong one is generated
// and printed once. An existing account with that email is promoted to admin.
import { and, eq, sql as raw } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { createDb } from '../db/client.js';
import { authIdentities, users } from '../db/schema.js';
import { hashPassword, PASSWORD_MIN } from '../auth/password.js';
import { newId } from '../lib/ids.js';

try { process.loadEnvFile('.env'); } catch { /* optional */ }
const email = (process.argv[2] ?? '').trim().toLowerCase();
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error('usage: npm run admin:create -- <email>');
  process.exit(2);
}
const allowlist = (process.env.ADMIN_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
if (allowlist.length > 0 && !allowlist.includes(email)) {
  console.error(`${email} is not in ADMIN_EMAILS; only ${allowlist.join(', ')} may use the admin panel.`);
  process.exit(2);
}
const generated = !process.env.NOOR_ADMIN_PASSWORD;
const password = process.env.NOOR_ADMIN_PASSWORD ?? randomBytes(15).toString('base64url');
if (password.length < PASSWORD_MIN) { console.error(`Password must be at least ${PASSWORD_MIN} characters.`); process.exit(2); }

const { db, sql } = createDb(process.env.DATABASE_URL ?? 'postgres://noor@127.0.0.1:54329/noor', { max: 1 });
const [existing] = await db.select().from(users).where(raw`lower(${users.email}) = ${email}`);
const userId = existing?.id ?? newId();
const hash = await hashPassword(password);
await db.transaction(async (tx) => {
  if (existing) await tx.update(users).set({ role: 'admin', status: 'active' }).where(eq(users.id, userId));
  else await tx.insert(users).values({ id: userId, email, role: 'admin', displayName: 'Admin' });
  const [identity] = await tx.select().from(authIdentities).where(and(eq(authIdentities.userId, userId), eq(authIdentities.provider, 'password')));
  if (identity) await tx.update(authIdentities).set({ passwordHash: hash }).where(eq(authIdentities.id, identity.id));
  else await tx.insert(authIdentities).values({ id: newId(), userId, provider: 'password', subject: email, passwordHash: hash });
});
console.log(`admin ready: ${email}${generated ? `\npassword (shown once, store it safely): ${password}` : ''}`);
await sql.end();
