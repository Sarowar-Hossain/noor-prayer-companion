import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { authIdentities, users } from '../src/db/schema.js';
import { hashPassword } from '../src/auth/password.js';
import { newId } from '../src/lib/ids.js';
import { GOOGLE_WEB_CLIENT, makeApp, resetDatabase } from './helpers.js';

const OWNER = 'owner@example.com';
const PASSWORD = 'owner password 123';
let t: Awaited<ReturnType<typeof makeApp>>;
let nextIdToken: string | null = null;

beforeAll(async () => {
  await resetDatabase();
  const fakeFetch: typeof fetch = async () => (nextIdToken
    ? new Response(JSON.stringify({ id_token: nextIdToken }), { status: 200, headers: { 'content-type': 'application/json' } })
    : new Response('{}', { status: 400 }));
  t = await makeApp({
    fetch: fakeFetch,
    env: { ADMIN_EMAILS: ` ${OWNER.toUpperCase()} `, GOOGLE_WEB_CLIENT_ID: GOOGLE_WEB_CLIENT, GOOGLE_WEB_CLIENT_SECRET: 'web-secret', PUBLIC_URL: 'http://api.noor.test' },
  });
});
afterAll(async () => { await t.close(); });

/** A browser with one cookie jar (paths ignored: enough for these flows). */
function browser() {
  const jar = new Map<string, string>();
  const request = async (path: string, init: { method?: string; form?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = { 'x-forwarded-for': '10.8.8.8' };
    if (jar.size) headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    let body: string | undefined;
    if (init.form) { body = new URLSearchParams(init.form).toString(); headers['content-type'] = 'application/x-www-form-urlencoded'; }
    const res = await t.app.request(path, { method: init.method ?? 'GET', headers, body, redirect: 'manual' });
    for (const cookie of res.headers.getSetCookie()) {
      const [pair] = cookie.split(';');
      const [name, value] = pair!.split('=');
      if (!value || /Max-Age=0/i.test(cookie)) jar.delete(name!); else jar.set(name!, value);
    }
    return { status: res.status, location: res.headers.get('location') ?? '', html: await res.text() };
  };
  return { request, jar };
}

async function googleRound(b: ReturnType<typeof browser>, email: string, sub = `sub-${email}`) {
  nextIdToken = await t.google.sign({ sub, email, email_verified: true, name: 'Owner' }, { aud: GOOGLE_WEB_CLIENT });
  const start = await b.request('/admin/google');
  expect(start.status).toBe(302);
  const google = new URL(start.location);
  expect(google.searchParams.get('redirect_uri')).toBe('http://api.noor.test/v1/auth/google/callback');
  return b.request(`/v1/auth/google/callback?code=c&state=${encodeURIComponent(google.searchParams.get('state')!)}`);
}

describe('admin panel: only the allowlisted owner, with Google or password', () => {
  it('offers Google on the sign-in page', async () => {
    expect((await browser().request('/admin/login')).html).toContain('Sign in with Google');
  });

  it('signs the owner in with Google and makes the account an admin', async () => {
    const b = browser();
    const back = await googleRound(b, OWNER);
    expect(back.status).toBe(200);
    expect(back.html).toContain('url=/admin');
    expect(b.jar.has('noor_admin')).toBe(true);
    expect(b.jar.has('noor_admin_oauth')).toBe(false);
    const home = await b.request('/admin');
    expect(home.status).toBe(200);
    expect(home.html).toContain('Overview');
    const [owner] = await t.deps.db.select().from(users).where(eq(users.email, OWNER));
    expect(owner!.role).toBe('admin');
    expect(owner!.emailVerified).toBe(true);
  });

  it('refuses any other Google account, even one with the admin role', async () => {
    const other = 'someone@example.com';
    await t.deps.db.insert(users).values({ id: newId(), email: other, role: 'admin', emailVerified: true });
    const b = browser();
    const back = await googleRound(b, other);
    expect(back.status).toBe(302);
    expect(new URL(back.location, 'http://x').searchParams.get('error')).toContain('cannot use the admin panel');
    expect(b.jar.has('noor_admin')).toBe(false);
    expect((await b.request('/admin')).location).toBe('/admin/login');
  });

  it('refuses a callback that this browser did not start (login CSRF)', async () => {
    const attacker = browser();
    nextIdToken = await t.google.sign({ sub: 'sub-owner', email: OWNER, email_verified: true }, { aud: GOOGLE_WEB_CLIENT });
    const start = await attacker.request('/admin/google');
    const state = new URL(start.location).searchParams.get('state')!;
    const victim = browser();
    const back = await victim.request(`/v1/auth/google/callback?code=c&state=${encodeURIComponent(state)}`);
    expect(new URL(back.location, 'http://x').searchParams.get('error')).toContain('another browser');
    expect(victim.jar.has('noor_admin')).toBe(false);
  });

  it('password sign-in works only for the allowlisted owner, and keeps working after Google', async () => {
    const [owner] = await t.deps.db.select().from(users).where(eq(users.email, OWNER));
    await t.deps.db.insert(authIdentities).values({ id: newId(), userId: owner!.id, provider: 'password', subject: OWNER, passwordHash: await hashPassword(PASSWORD) });
    const ok = await browser().request('/admin/login', { method: 'POST', form: { email: OWNER, password: PASSWORD } });
    expect(ok.status).toBe(303);
    expect(ok.location).toBe('/admin');

    // Google again does not remove the password.
    await googleRound(browser(), OWNER, 'sub-owner@example.com');
    expect((await browser().request('/admin/login', { method: 'POST', form: { email: OWNER, password: PASSWORD } })).status).toBe(303);

    const editorEmail = 'editor@example.com';
    const editorId = newId();
    await t.deps.db.insert(users).values({ id: editorId, email: editorEmail, role: 'admin' });
    await t.deps.db.insert(authIdentities).values({ id: newId(), userId: editorId, provider: 'password', subject: editorEmail, passwordHash: await hashPassword(PASSWORD) });
    const refused = await browser().request('/admin/login', { method: 'POST', form: { email: editorEmail, password: PASSWORD } });
    expect(refused.status).toBe(400);
    expect(refused.html).toContain('cannot use the admin panel');
  });
});
