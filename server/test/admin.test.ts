import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { authIdentities, sources, tags, users } from '../src/db/schema.js';
import { hashPassword } from '../src/auth/password.js';
import { newId } from '../src/lib/ids.js';
import { makeApp, register, resetDatabase, uniqueEmail } from './helpers.js';

let t: Awaited<ReturnType<typeof makeApp>>;
const PASSWORD = 'editor password 123';

beforeAll(async () => {
  await resetDatabase();
  t = await makeApp();
});
afterAll(async () => { await t.close(); });

async function staff(role: 'editor' | 'admin') {
  const email = uniqueEmail(role);
  const id = newId();
  await t.deps.db.insert(users).values({ id, email, role });
  await t.deps.db.insert(authIdentities).values({ id: newId(), userId: id, provider: 'password', subject: email, passwordHash: await hashPassword(PASSWORD) });
  return { id, email };
}

/** A tiny browser: keeps the admin cookie and reads the CSRF token from pages. */
async function browser(email: string, password = PASSWORD) {
  let cookie = '';
  const request = async (method: string, path: string, form?: Record<string, string | string[]>) => {
    const headers: Record<string, string> = { 'x-forwarded-for': '10.9.9.9' };
    if (cookie) headers.cookie = cookie;
    let body: string | undefined;
    if (form) {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(form)) for (const one of ([] as string[]).concat(v)) params.append(k, one);
      body = params.toString();
      headers['content-type'] = 'application/x-www-form-urlencoded';
    }
    const res = await t.app.request(path, { method, headers, body, redirect: 'manual' });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0]!.includes('=;') || /Max-Age=0/i.test(set) ? '' : set.split(';')[0]!;
    return { status: res.status, location: res.headers.get('location') ?? '', html: await res.text(), headers: res.headers };
  };
  const login = await request('POST', '/admin/login', { email, password });
  const csrf = async (path = '/admin') => /name="_csrf" value="([^"]+)"/.exec((await request('GET', path)).html)?.[1] ?? '';
  return { request, login, csrf };
}

describe('admin panel', () => {
  it('only lets editors and admins in', async () => {
    const user = await register(t.call);
    const asUser = await browser(user.email, 'correct horse battery');
    expect(asUser.login.status).toBe(400);
    expect(asUser.login.html).toContain('cannot use the admin panel');
    expect((await asUser.request('GET', '/admin')).location).toBe('/admin/login');

    const editor = await staff('editor');
    const b = await browser(editor.email);
    expect(b.login.status).toBe(303);
    const home = await b.request('GET', '/admin');
    expect(home.status).toBe(200);
    expect(home.html).toContain('Overview');
    expect(home.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    // Editors cannot manage users.
    expect((await b.request('GET', '/admin/users')).status).toBe(403);
  });

  it('refuses forms without the CSRF token', async () => {
    const editor = await staff('editor');
    const b = await browser(editor.email);
    const res = await b.request('POST', '/admin/tags', { slug: 'csrf-test', kind: 'topic', name_en: 'x', name_bn: '' });
    expect(res.status).toBe(403);
    const token = await b.csrf();
    const ok = await b.request('POST', '/admin/tags', { _csrf: token, slug: 'csrf-test', kind: 'topic', name_en: 'CSRF', name_bn: '' });
    expect(ok.status).toBe(303);
  });

  it('will not publish an unverified ayah, and publishes a sourced quote that apps then receive', async () => {
    const editor = await staff('editor');
    const b = await browser(editor.email);
    const token = await b.csrf('/admin/items/new');
    const [tag] = await t.deps.db.select().from(tags).where(eq(tags.slug, 'patience'));
    const [source] = await t.deps.db.select().from(sources);

    const fake = await b.request('POST', '/admin/items', {
      _csrf: token, type: 'ayah', status: 'published', verification: 'unverified', sourceId: '', reference: '', originalText: 'not a real verse', originalLang: 'ar',
      attribution: '', grade: '', tr_bn: '', trby_bn: '', tr_en: '', trby_en: '',
    });
    expect(fake.location).toContain('error=');
    expect(new URLSearchParams(fake.location.split('?')[1]).get('error')).toContain('only be published after it is verified');

    const quote = await b.request('POST', '/admin/items', {
      _csrf: token, type: 'quote', status: 'published', verification: 'unverified', sourceId: source!.id, reference: '', originalText: 'Patience is beautiful.',
      originalLang: 'en', attribution: 'Test editor', grade: '', tr_bn: 'ধৈর্যই সুন্দর।', trby_bn: 'Noor', trv_bn: 'verified', tr_en: '', trby_en: '', tagIds: [tag!.id],
    });
    expect(quote.status).toBe(303);
    expect(quote.location).toMatch(/^\/admin\/items\/[0-9a-f-]{36}\?ok=Saved/);
    const id = quote.location.split('/')[3]!.split('?')[0]!;

    const reader = await register(t.call);
    const lib = await t.call('GET', `/v1/library/items/${id}`, { token: reader.accessToken });
    expect(lib.status).toBe(200);
    expect(lib.json.translations).toEqual([{ lang: 'bn', text: 'ধৈর্যই সুন্দর।', translator: 'Noor', verification: 'verified' }]);
    expect(lib.json.tagIds).toEqual([tag!.id]);
    const byTag = await t.call('GET', '/v1/library/items?tag=patience', { token: reader.accessToken });
    expect(byTag.json.items.map((i: any) => i.id)).toContain(id);

    // Archiving removes it from apps: sync sends a tombstone.
    const before = (await t.call('GET', '/v1/sync?since=0&limit=1000', { token: reader.accessToken })).json.next;
    const edit = await b.request('POST', `/admin/items/${id}`, {
      _csrf: token, type: 'quote', status: 'archived', verification: 'unverified', sourceId: source!.id, reference: '', originalText: 'Patience is beautiful.',
      originalLang: 'en', attribution: 'Test editor', grade: '', tr_bn: '', trby_bn: '', tr_en: '', trby_en: '',
    });
    expect(edit.status).toBe(303);
    const pull = await t.call('GET', `/v1/sync?since=${before}`, { token: reader.accessToken });
    expect(pull.json.changes.find((c: any) => c.table === 'content_items' && c.row.id === id)?.deleted).toBe(true);
    expect((await t.call('GET', `/v1/library/items/${id}`, { token: reader.accessToken })).status).toBe(404);
  });

  it('lets an admin change roles and disable an account (ending its sessions)', async () => {
    const admin = await staff('admin');
    const target = await register(t.call);
    const b = await browser(admin.email);
    const page = await b.request('GET', '/admin/users');
    expect(page.status).toBe(200);
    expect(page.html).toContain(target.email);
    const token = await b.csrf('/admin/users');
    const res = await b.request('POST', `/admin/users/${target.user.id}`, { _csrf: token, role: 'editor', status: 'disabled' });
    expect(res.status).toBe(303);
    const [row] = await t.deps.db.select().from(users).where(eq(users.id, target.user.id));
    expect(row!.role).toBe('editor');
    expect((await t.call('GET', '/v1/me', { token: target.accessToken })).status).toBe(401);
    expect((await t.call('POST', '/v1/auth/login', { body: { email: target.email, password: 'correct horse battery' } })).status).toBe(403);
    // Not on yourself.
    const self = await b.request('POST', `/admin/users/${admin.id}`, { _csrf: token, role: 'user', status: 'active' });
    expect(new URLSearchParams(self.location.split('?')[1]).get('error')).toContain('cannot change your own');
  });

  it('escapes content in pages', async () => {
    const editor = await staff('editor');
    const b = await browser(editor.email);
    const token = await b.csrf('/admin/items/new');
    await b.request('POST', '/admin/items', {
      _csrf: token, type: 'quote', status: 'draft', verification: 'unverified', sourceId: '', reference: '<script>alert(1)</script>', originalText: '<img src=x onerror=alert(1)>',
      originalLang: 'en', attribution: '', grade: '', tr_bn: '', trby_bn: '', tr_en: '', trby_en: '',
    });
    const list = await b.request('GET', '/admin/items?status=draft');
    expect(list.html).not.toContain('<script>alert(1)</script>');
    expect(list.html).not.toContain('<img src=x');
    expect(list.html).toContain('&lt;script&gt;');
  });

  it('logs out', async () => {
    const editor = await staff('editor');
    const b = await browser(editor.email);
    const token = await b.csrf();
    expect((await b.request('POST', '/admin/logout', { _csrf: token })).location).toBe('/admin/login');
    expect((await b.request('GET', '/admin')).location).toBe('/admin/login');
  });
});
