import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '../src/lib/ids.js';
import { makeApp, register, resetDatabase, uniqueEmail } from './helpers.js';

let t: Awaited<ReturnType<typeof makeApp>>;

beforeAll(async () => {
  await resetDatabase();
  t = await makeApp();
});
afterAll(async () => { await t.close(); });

describe('health', () => {
  it('reports ok with the API version', async () => {
    const res = await t.call('GET', '/health');
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, api: 1 });
  });
});

describe('public pages', () => {
  it('serves home, privacy policy and terms without signing in', async () => {
    for (const path of ['/', '/privacy', '/terms']) {
      const res = await t.call('GET', path);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/html');
    }
    expect((await t.call('GET', '/privacy')).text).toContain('Limited Use');
  });
});

describe('email + password', () => {
  it('registers, signs in and reads the profile', async () => {
    const email = uniqueEmail();
    const reg = await register(t.call, email);
    expect(reg.user.email).toBe(email);
    expect(reg.user.role).toBe('user');
    expect(reg.deviceId).toMatch(/[0-9a-f-]{36}/);
    const login = await t.call('POST', '/v1/auth/login', { body: { email: email.toUpperCase(), password: 'correct horse battery' } });
    expect(login.status).toBe(200);
    const me = await t.call('GET', '/v1/me', { token: login.json.accessToken });
    expect(me.status).toBe(200);
    expect(me.json.providers).toEqual(['password']);
  });

  it('rejects a wrong password, a short password and a duplicate email', async () => {
    const { email } = await register(t.call);
    expect((await t.call('POST', '/v1/auth/login', { body: { email, password: 'wrong password' } })).json.error.code).toBe('invalid_credentials');
    expect((await t.call('POST', '/v1/auth/login', { body: { email: uniqueEmail(), password: 'whatever1' } })).status).toBe(401);
    expect((await t.call('POST', '/v1/auth/register', { body: { email: uniqueEmail(), password: 'short' } })).status).toBe(400);
    expect((await t.call('POST', '/v1/auth/register', { body: { email, password: 'another long one' } })).status).toBe(409);
  });

  it('requires a token for protected routes', async () => {
    expect((await t.call('GET', '/v1/me')).status).toBe(401);
    expect((await t.call('GET', '/v1/me', { token: 'not-a-jwt' })).status).toBe(401);
  });

  it('rate-limits repeated failed logins for one email', async () => {
    const { email } = await register(t.call);
    let last = 0;
    for (let i = 0; i < 12; i += 1) last = (await t.call('POST', '/v1/auth/login', { body: { email, password: 'nope nope nope' } })).status;
    expect(last).toBe(429);
  });
});

describe('sessions', () => {
  it('rotates refresh tokens and treats reuse as theft', async () => {
    const reg = await register(t.call);
    const first = await t.call('POST', '/v1/auth/refresh', { body: { refreshToken: reg.refreshToken } });
    expect(first.status).toBe(200);
    expect(first.json.refreshToken).not.toBe(reg.refreshToken);
    expect((await t.call('GET', '/v1/me', { token: first.json.accessToken })).status).toBe(200);

    // The old token again: rejected, and the whole login is revoked.
    expect((await t.call('POST', '/v1/auth/refresh', { body: { refreshToken: reg.refreshToken } })).status).toBe(401);
    expect((await t.call('GET', '/v1/me', { token: first.json.accessToken })).status).toBe(401);
    expect((await t.call('POST', '/v1/auth/refresh', { body: { refreshToken: first.json.refreshToken } })).status).toBe(401);
  });

  it('logout ends access at once', async () => {
    const reg = await register(t.call);
    expect((await t.call('POST', '/v1/auth/logout', { token: reg.accessToken })).status).toBe(204);
    expect((await t.call('GET', '/v1/me', { token: reg.accessToken })).status).toBe(401);
    expect((await t.call('POST', '/v1/auth/refresh', { body: { refreshToken: reg.refreshToken } })).status).toBe(401);
  });

  it('lists sessions and revokes another device', async () => {
    const reg = await register(t.call);
    const second = await t.call('POST', '/v1/auth/login', { body: { email: reg.email, password: 'correct horse battery', device: { platform: 'android', name: 'Phone' } } });
    const list = await t.call('GET', '/v1/me/sessions', { token: reg.accessToken });
    expect(list.json.sessions).toHaveLength(2);
    const other = list.json.sessions.find((s: any) => !s.current);
    expect(other.device.platform).toBe('android');
    expect((await t.call('DELETE', `/v1/me/sessions/${other.id}`, { token: reg.accessToken })).status).toBe(204);
    expect((await t.call('GET', '/v1/me', { token: second.json.accessToken })).status).toBe(401);
  });
});

describe('google', () => {
  it('creates an account from a verified Google token and signs the same person in again', async () => {
    const email = uniqueEmail('g');
    const token = await t.google.sign({ sub: `sub-${email}`, email, email_verified: true, name: 'Amina' });
    const first = await t.call('POST', '/v1/auth/google', { body: { idToken: token, device: { platform: 'windows' } } });
    expect(first.status).toBe(200);
    expect(first.json.user.emailVerified).toBe(true);
    expect(first.json.user.displayName).toBe('Amina');
    const again = await t.call('POST', '/v1/auth/google', { body: { idToken: await t.google.sign({ sub: `sub-${email}`, email, email_verified: true }) } });
    expect(again.json.user.id).toBe(first.json.user.id);
  });

  it('rejects tokens for another app, unverified emails and garbage', async () => {
    const email = uniqueEmail('g');
    const wrongAud = await t.google.sign({ sub: 'x1', email, email_verified: true }, { aud: 'someone-else' });
    expect((await t.call('POST', '/v1/auth/google', { body: { idToken: wrongAud } })).status).toBe(401);
    const wrongIss = await t.google.sign({ sub: 'x2', email, email_verified: true }, { iss: 'https://evil.example' });
    expect((await t.call('POST', '/v1/auth/google', { body: { idToken: wrongIss } })).status).toBe(401);
    const unverified = await t.google.sign({ sub: 'x3', email, email_verified: false });
    expect((await t.call('POST', '/v1/auth/google', { body: { idToken: unverified } })).json.error.code).toBe('google_email_unverified');
    expect((await t.call('POST', '/v1/auth/google', { body: { idToken: 'x'.repeat(40) } })).status).toBe(401);
  });

  it('linking to an unverified password account removes that password (pre-hijack defence)', async () => {
    const reg = await register(t.call);
    const res = await t.call('POST', '/v1/auth/google', { body: { idToken: await t.google.sign({ sub: `sub-${reg.email}`, email: reg.email, email_verified: true }) } });
    expect(res.json.user.id).toBe(reg.user.id);
    expect((await t.call('POST', '/v1/auth/login', { body: { email: reg.email, password: 'correct horse battery' } })).status).toBe(401);
    expect((await t.call('GET', '/v1/me', { token: reg.accessToken })).status).toBe(401);
    expect((await t.call('GET', '/v1/me', { token: res.json.accessToken })).json.providers).toEqual(['google']);
  });
});

describe('library', () => {
  it('lists the seeded verified verses with their source', async () => {
    const reg = await register(t.call);
    const res = await t.call('GET', '/v1/library/items?type=ayah&limit=100', { token: reg.accessToken });
    expect(res.status).toBe(200);
    expect(res.json.items.length).toBeGreaterThanOrEqual(5);
    const item = res.json.items[0];
    expect(item.verification).toBe('verified');
    expect(item.originalLang).toBe('ar');
    expect(item.source.title).toMatch(/Tanzil/);
    expect(item.reference).toMatch(/^Quran \d+:\d+$/);
    expect(item).not.toHaveProperty('createdBy');
  });

  it('searches and pages', async () => {
    const reg = await register(t.call);
    const search = await t.call('GET', `/v1/library/items?q=${encodeURIComponent('Quran 94:5')}`, { token: reg.accessToken });
    expect(search.json.items.map((i: any) => i.reference)).toContain('Quran 94:5');
    const page1 = await t.call('GET', '/v1/library/items?limit=2', { token: reg.accessToken });
    expect(page1.json.items).toHaveLength(2);
    const page2 = await t.call('GET', `/v1/library/items?limit=2&cursor=${page1.json.nextCursor}`, { token: reg.accessToken });
    expect(page2.json.items[0].id).not.toBe(page1.json.items[0].id);
    expect((await t.call('GET', '/v1/library/tags', { token: reg.accessToken })).json.tags.length).toBeGreaterThanOrEqual(10);
  });
});

describe('sync', () => {
  async function pullAll(token: string, since = 0, limit = 3) {
    const changes: any[] = [];
    let cursor = since;
    for (let i = 0; i < 200; i += 1) {
      const res = await t.call('GET', `/v1/sync?since=${cursor}&limit=${limit}`, { token });
      expect(res.status).toBe(200);
      changes.push(...res.json.changes);
      expect(res.json.next).toBeGreaterThanOrEqual(cursor);
      cursor = res.json.next;
      if (!res.json.hasMore) break;
    }
    return { changes, cursor };
  }

  it('pulls the library page by page without gaps or repeats', async () => {
    const reg = await register(t.call);
    const small = await pullAll(reg.accessToken, 0, 3);
    const big = await pullAll(reg.accessToken, 0, 1000);
    const key = (c: any) => `${c.table}:${c.row.id ?? c.row.namespace ?? c.row.itemId}:${c.version}`;
    expect(small.changes.map(key)).toEqual(big.changes.map(key));
    expect(new Set(small.changes.map(key)).size).toBe(small.changes.length);
    const tables = new Set(big.changes.map((c) => c.table));
    expect(tables).toContain('sources');
    expect(tables).toContain('content_items');
    expect(tables).toContain('tags');
    // Nothing new after the cursor.
    expect((await t.call('GET', `/v1/sync?since=${big.cursor}`, { token: reg.accessToken })).json.changes).toEqual([]);
  });

  it("pushes the user's own rows, keeps them private and detects conflicts", async () => {
    const a = await register(t.call);
    const b = await register(t.call);
    const { cursor } = await pullAll(a.accessToken, 0, 1000);
    const custom = newId();
    const library = (await t.call('GET', '/v1/library/items?limit=1', { token: a.accessToken })).json.items[0];
    const push = await t.call('POST', '/v1/sync', {
      token: a.accessToken,
      body: {
        changes: [
          { table: 'user_item_states', row: { itemId: custom, favorite: true, position: 0 } },
          { table: 'content_items', row: { id: custom, type: 'custom', originalText: 'নিশ্চয়ই কষ্টের সঙ্গে স্বস্তি আছে', originalLang: 'bn' } },
          { table: 'user_item_states', row: { itemId: library.id, hidden: true, position: 1 } },
          { table: 'user_settings', row: { namespace: 'taskbarReminder', data: { schema: 1, intervalMinutes: 30, shuffle: false } } },
          { table: 'reminders', row: { id: newId(), kind: 'content', itemId: custom, schedule: { type: 'daily', minute: 420 }, timezone: 'Asia/Dhaka' } },
        ],
      },
    });
    expect(push.status).toBe(200);
    expect(push.json.rejected).toEqual([]);
    expect(push.json.conflicts).toEqual([]);
    expect(push.json.applied).toHaveLength(5);

    const mine = await pullAll(a.accessToken, cursor, 1000);
    expect(mine.changes.find((c) => c.table === 'content_items')?.row.originalText).toBe('নিশ্চয়ই কষ্টের সঙ্গে স্বস্তি আছে');
    expect(mine.changes.find((c) => c.table === 'content_items')?.row.verification).toBe('unverified');
    expect(mine.changes.filter((c) => c.table === 'user_item_states')).toHaveLength(2);
    expect(mine.changes.find((c) => c.table === 'user_settings')?.row.data.intervalMinutes).toBe(30);

    // Another user sees none of it and cannot touch it.
    const theirs = await pullAll(b.accessToken, cursor, 1000);
    expect(theirs.changes).toEqual([]);
    const steal = await t.call('POST', '/v1/sync', { token: b.accessToken, body: { changes: [{ table: 'content_items', row: { id: custom, type: 'custom', originalText: 'mine now' } }] } });
    expect(steal.json.rejected[0].reason).toBe('not_yours');
    const ref = await t.call('POST', '/v1/sync', { token: b.accessToken, body: { changes: [{ table: 'user_item_states', row: { itemId: custom, favorite: true } }] } });
    expect(ref.json.rejected[0].reason).toBe('unknown_item');

    // A stale baseVersion is a conflict; the current one applies.
    const settingsVersion = mine.changes.find((c) => c.table === 'user_settings')!.version;
    const stale = await t.call('POST', '/v1/sync', { token: a.accessToken, body: { changes: [{ table: 'user_settings', baseVersion: settingsVersion - 1, row: { namespace: 'taskbarReminder', data: { schema: 1, intervalMinutes: 60 } } }] } });
    expect(stale.json.conflicts[0].server.data.intervalMinutes).toBe(30);
    const fresh = await t.call('POST', '/v1/sync', { token: a.accessToken, body: { changes: [{ table: 'user_settings', baseVersion: settingsVersion, row: { namespace: 'taskbarReminder', data: { schema: 1, intervalMinutes: 60 } } }] } });
    expect(fresh.json.applied).toHaveLength(1);

    // Deleting is a tombstone.
    const del = await t.call('POST', '/v1/sync', { token: a.accessToken, body: { changes: [{ table: 'content_items', baseVersion: Number.MAX_SAFE_INTEGER, row: { id: custom, type: 'custom', originalText: 'x', deletedAt: new Date().toISOString() } }] } });
    expect(del.json.applied).toHaveLength(1);
    const after = await pullAll(a.accessToken, mine.cursor, 1000);
    expect(after.changes.find((c) => c.table === 'content_items' && c.row.id === custom)?.deleted).toBe(true);
  });

  it('validates pushed rows', async () => {
    const a = await register(t.call);
    const bad = await t.call('POST', '/v1/sync', { token: a.accessToken, body: { changes: [{ table: 'content_items', row: { id: newId(), type: 'ayah', originalText: 'fake verse' } }] } });
    expect(bad.status).toBe(400);
    const sneaky = await t.call('POST', '/v1/sync', { token: a.accessToken, body: { changes: [{ table: 'users', row: { id: a.user.id, role: 'admin' } }] } });
    expect(sneaky.status).toBe(400);
  });
});

describe('events (opt-in learning signal)', () => {
  it('drops events until the user opts in, and forgets them when they opt out', async () => {
    const a = await register(t.call);
    const item = (await t.call('GET', '/v1/library/items?limit=1', { token: a.accessToken })).json.items[0];
    const events = { events: [{ itemId: item.id, event: 'shown', surface: 'taskbar', localHour: 9, occurredAt: new Date().toISOString() }, { itemId: newId(), event: 'clicked', surface: 'card', occurredAt: new Date().toISOString() }] };
    expect((await t.call('POST', '/v1/events', { token: a.accessToken, body: events })).json.stored).toBe(0);

    const optIn = await t.call('PATCH', '/v1/me', { token: a.accessToken, body: { personalization: true } });
    expect(optIn.json.user.personalization).toBe(true);
    expect((await t.call('POST', '/v1/events', { token: a.accessToken, body: events })).json.stored).toBe(2);
    const count = async () => Number((await t.deps.db.execute(`select count(*)::int as n from interaction_events where user_id = '${a.user.id}'` as any) as any)[0].n);
    expect(await count()).toBe(2);

    await t.call('PATCH', '/v1/me', { token: a.accessToken, body: { personalization: false } });
    expect(await count()).toBe(0);
  });
});

describe('account deletion', () => {
  it('deletes the account and everything stored for it', async () => {
    const a = await register(t.call);
    await t.call('POST', '/v1/sync', { token: a.accessToken, body: { changes: [{ table: 'content_items', row: { id: newId(), type: 'custom', originalText: 'to be deleted' } }] } });
    expect((await t.call('DELETE', '/v1/me', { token: a.accessToken, body: { confirm: 'no' } })).status).toBe(400);
    expect((await t.call('DELETE', '/v1/me', { token: a.accessToken, body: { confirm: 'DELETE' } })).status).toBe(204);
    expect((await t.call('POST', '/v1/auth/login', { body: { email: a.email, password: 'correct horse battery' } })).status).toBe(401);
    const left = await t.deps.db.execute(`select count(*)::int as n from content_items where owner_user_id = '${a.user.id}'` as any) as any;
    expect(left[0].n).toBe(0);
  });
});
