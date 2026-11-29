// A deliberately small, server-rendered admin panel: plain HTML forms, no build step.
// Editors manage content, sources and tags; admins also manage users.
import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import { secureHeaders } from 'hono/secure-headers';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, asc, count, desc, eq, ilike, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Child } from 'hono/jsx';
import type { Ctx, Env } from '../context.js';
import { clientIp } from '../context.js';
import { authIdentities, CONTENT_TYPES, contentItems, contentItemTags, contentTranslations, sessions, sources, tags, users } from '../db/schema.js';
import { dummyHash, verifyPassword } from '../auth/password.js';
import { ApiError } from '../lib/errors.js';
import { newId, randomToken } from '../lib/ids.js';
import { googleAuthorizeUrl, signState } from '../routes/google-flow.js';
import { ADMIN_COOKIE as COOKIE, ADMIN_OAUTH_COOKIE, adminHash, canUseAdminPanel, startAdminSession } from './session.js';
import { ADMIN_LANGS, deleteItems, itemInput, saveItem } from './content.js';
import { CsrfContext, CsrfField, Layout } from './layout.js';


type Flash = { kind: 'ok' | 'error'; text: string } | undefined;

function flashFrom(c: Ctx): Flash {
  const ok = c.req.query('ok');
  const error = c.req.query('error');
  return error ? { kind: 'error', text: error } : ok ? { kind: 'ok', text: ok } : undefined;
}

const go = (c: Ctx, path: string, flash?: { ok?: string; error?: string }) => {
  const query = flash ? `?${new URLSearchParams(Object.entries(flash).filter(([, v]) => v) as [string, string][])}` : '';
  return c.redirect(`${path}${query}`, 303);
};

function page(c: Ctx, title: string, body: Child, flash: Flash = flashFrom(c), status: 200 | 400 = 200) {
  const user = c.get('adminUser');
  return c.html(
    <CsrfContext.Provider value={c.get('csrf') ?? ''}>
      <Layout title={title} user={user} flash={flash}>{body}</Layout>
    </CsrfContext.Provider>,
    status,
  );
}

const csrfFor = (secret: string, sessionId: string) => createHmac('sha256', secret).update(`csrf:${sessionId}`).digest('base64url');

/** Loads the signed-in editor from the cookie and checks CSRF on every POST. */
const adminSession = createMiddleware<Env>(async (c, next) => {
  const token = getCookie(c, COOKIE);
  const { db, config } = c.var.deps;
  if (token) {
    const [row] = await db.select({ session: sessions, user: users }).from(sessions).innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.refreshHash, adminHash(token)), isNull(sessions.revokedAt)));
    if (row && row.session.expiresAt.getTime() > Date.now() && canUseAdminPanel(row.user, config)) {
      c.set('adminUser', { id: row.user.id, email: row.user.email, role: row.user.role });
      c.set('csrf', csrfFor(config.JWT_SECRET, row.session.id));
    }
  }
  if (c.req.method === 'POST' && c.get('adminUser')) {
    // Parsed with `all` once: Hono caches the first parse for every later handler.
    const body = await c.req.parseBody({ all: true });
    const sent = typeof body._csrf === 'string' ? body._csrf : '';
    const expected = c.get('csrf');
    if (!sent || sent.length !== expected.length || !timingSafeEqual(Buffer.from(sent), Buffer.from(expected))) {
      return c.text('Invalid form token. Reload the page and try again.', 403);
    }
  }
  await next();
});

const signedIn = createMiddleware<Env>(async (c, next) => {
  if (!c.get('adminUser')) return c.redirect('/admin/login', 303);
  await next();
});

const adminOnly = createMiddleware<Env>(async (c, next) => {
  if (c.get('adminUser')?.role !== 'admin') return c.text('Admins only', 403);
  await next();
});

const str = (value: unknown) => (typeof value === 'string' ? value : '');
const googleReady = (c: Ctx) => Boolean(c.var.deps.config.GOOGLE_WEB_CLIENT_ID && c.var.deps.config.GOOGLE_WEB_CLIENT_SECRET);

// ---------------------------------------------------------------- pages

const LoginPage = ({ error, email, google }: { error?: string | undefined; email?: string | undefined; google?: boolean }) => (
  <div class="card" style="max-width:380px;margin:60px auto">
    <h1>Noor admin</h1>
    {error && <div class="flash error">{error}</div>}
    {google && <div class="actions" style="margin-top:0"><a class="btn" href="/admin/google" style="width:100%;text-align:center">Sign in with Google</a></div>}
    {google && <p class="muted" style="text-align:center">or with the admin password</p>}
    <form method="post" action="/admin/login">
      <label for="email">Email</label><input id="email" name="email" type="email" required value={email ?? ''} autocomplete="username" />
      <label for="password">Password</label><input id="password" name="password" type="password" required autocomplete="current-password" />
      <div class="actions"><button type="submit">Sign in</button></div>
    </form>
    <p class="muted">Only the Noor administrator can sign in here.</p>
  </div>
);

type ItemRow = typeof contentItems.$inferSelect;
type SourceRow = typeof sources.$inferSelect;
type TagRow = typeof tags.$inferSelect;

const ItemForm = ({ item, translations, itemTagIds, allSources, allTags }: {
  item: Partial<ItemRow> | null; translations: { lang: string; text: string; translator: string; verification: string }[]; itemTagIds: string[]; allSources: SourceRow[]; allTags: TagRow[];
}) => (
  <form method="post" action={item?.id ? `/admin/items/${item.id}` : '/admin/items'}>
    <CsrfField />
    <div class="row">
      <div><label>Type</label><select name="type">{CONTENT_TYPES.filter((t) => t !== 'custom').map((t) => <option value={t} selected={item?.type === t}>{t}</option>)}</select></div>
      <div><label>Status</label><select name="status">{['draft', 'published', 'archived'].map((s) => <option value={s} selected={(item?.status ?? 'draft') === s}>{s}</option>)}</select></div>
      <div><label>Verification</label><select name="verification">{['unverified', 'verified'].map((v) => <option value={v} selected={(item?.verification ?? 'unverified') === v}>{v}</option>)}</select></div>
      <div><label>Original language</label><input name="originalLang" value={item?.originalLang ?? 'ar'} placeholder="ar, bn, en" /></div>
    </div>
    <label>Original text</label>
    <textarea name="originalText" required dir="auto" class={item?.originalLang === 'ar' ? 'ar' : ''}>{item?.originalText ?? ''}</textarea>
    <div class="row">
      <div><label>Reference (e.g. Quran 94:5, Sahih al-Bukhari 6018)</label><input name="reference" value={item?.reference ?? ''} /></div>
      <div><label>Source</label><select name="sourceId"><option value="">— none —</option>{allSources.map((s) => <option value={s.id} selected={item?.sourceId === s.id}>{s.title}</option>)}</select></div>
      <div><label>Attributed to (sayings)</label><input name="attribution" value={item?.attribution ?? ''} /></div>
      <div><label>Grade (hadith)</label><input name="grade" value={item?.grade ?? ''} placeholder="Sahih, Hasan, …" /></div>
    </div>
    {ADMIN_LANGS.map((lang) => {
      const t = translations.find((x) => x.lang === lang);
      return (
        <div class="row">
          <div style="grid-column:span 3"><label>Translation ({lang === 'bn' ? 'Bengali' : 'English'}) — leave empty for none</label><textarea name={`tr_${lang}`} dir="auto">{t?.text ?? ''}</textarea></div>
          <div><label>Translator</label><input name={`trby_${lang}`} value={t?.translator ?? ''} />
            <label>Translation checked</label><select name={`trv_${lang}`}>{['unverified', 'verified'].map((v) => <option value={v} selected={(t?.verification ?? 'unverified') === v}>{v}</option>)}</select></div>
        </div>
      );
    })}
    <label>Tags</label>
    <div class="tags">{allTags.map((t) => <label><input type="checkbox" name="tagIds" value={t.id} checked={itemTagIds.includes(t.id)} />{t.names.en ?? t.slug} <span class="muted">({t.kind})</span></label>)}</div>
    <p class="muted">An ayah or hadith can only be published when it is verified, has a source and a reference. Apps show an ayah or hadith translation only when it is marked checked.</p>
    <div class="actions"><button type="submit">Save</button><a class="btn secondary" href="/admin/items">Cancel</a></div>
  </form>
);

// ---------------------------------------------------------------- router

export const adminRoutes = new Hono<Env>()
  .use(secureHeaders({
    contentSecurityPolicy: { defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], formAction: ["'self'"], frameAncestors: ["'none'"] },
    referrerPolicy: 'same-origin',
  }))
  .use(adminSession)

  .get('/login', (c) => (c.get('adminUser') ? c.redirect('/admin', 303) : page(c, 'Sign in', <LoginPage error={c.req.query('error')} google={googleReady(c)} />, undefined)))
  // Google sign-in: the Google step and the callback live in routes/google-flow.ts.
  .get('/google', (c) => {
    const { config } = c.var.deps;
    if (!googleReady(c)) return go(c, '/admin/login', { error: 'Google sign-in is not set up on this server.' });
    const nonce = randomToken();
    setCookie(c, ADMIN_OAUTH_COOKIE, nonce, { path: '/v1/auth/google', httpOnly: true, sameSite: 'Lax', secure: config.PUBLIC_URL.startsWith('https://'), maxAge: 600 });
    return c.redirect(googleAuthorizeUrl(config, signState(config.JWT_SECRET, { a: nonce, e: Date.now() + 10 * 60 * 1000 })), 302);
  })
  .post('/login', async (c) => {
    const body = await c.req.parseBody({ all: true });
    const email = str(body.email).trim().toLowerCase();
    const password = str(body.password);
    const { db, limiter, config } = c.var.deps;
    try {
      limiter.check(`admin-login:${clientIp(c)}`, 10, 15 * 60 * 1000);
    } catch (error) {
      if (error instanceof ApiError) return page(c, 'Sign in', <LoginPage error={error.message} email={email} google={googleReady(c)} />, undefined, 400);
      throw error;
    }
    const [identity] = await db.select({ identity: authIdentities, user: users }).from(authIdentities).innerJoin(users, eq(users.id, authIdentities.userId))
      .where(and(eq(authIdentities.provider, 'password'), eq(authIdentities.subject, email)));
    const ok = identity?.identity.passwordHash ? await verifyPassword(identity.identity.passwordHash, password) : (await verifyPassword(await dummyHash(), password), false);
    if (!identity || !ok || !canUseAdminPanel(identity.user, config)) {
      return page(c, 'Sign in', <LoginPage error="Email or password is incorrect, or this account cannot use the admin panel." email={email} google={googleReady(c)} />, undefined, 400);
    }
    await startAdminSession(c, identity.user.id);
    return c.redirect('/admin', 303);
  })
  .post('/logout', async (c) => {
    const token = getCookie(c, COOKIE);
    if (token) await c.var.deps.db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.refreshHash, adminHash(token)));
    deleteCookie(c, COOKIE, { path: '/admin' });
    return c.redirect('/admin/login', 303);
  })

  .use(signedIn)

  .get('/', async (c) => {
    const { db } = c.var.deps;
    const byType = await db.select({ type: contentItems.type, status: contentItems.status, n: count() }).from(contentItems)
      .where(and(isNull(contentItems.ownerUserId), isNull(contentItems.deletedAt))).groupBy(contentItems.type, contentItems.status);
    const [userCount] = await db.select({ n: count() }).from(users).where(isNull(users.deletedAt));
    const [customCount] = await db.select({ n: count() }).from(contentItems).where(and(sql`${contentItems.ownerUserId} is not null`, isNull(contentItems.deletedAt)));
    const types = CONTENT_TYPES.filter((t) => t !== 'custom');
    return page(c, 'Overview', (
      <>
        <h1>Overview</h1>
        <div class="row">
          <div class="card"><div class="muted">Users</div><div style="font-size:28px">{userCount?.n ?? 0}</div></div>
          <div class="card"><div class="muted">Users' own messages</div><div style="font-size:28px">{customCount?.n ?? 0}</div></div>
        </div>
        <h1 style="margin-top:24px">Library</h1>
        <table>
          <tr><th>Type</th><th>Published</th><th>Draft</th><th>Archived</th></tr>
          {types.map((t) => (
            <tr><td><a href={`/admin/items?type=${t}`}>{t}</a></td>{['published', 'draft', 'archived'].map((s) => <td>{byType.find((r) => r.type === t && r.status === s)?.n ?? 0}</td>)}</tr>
          ))}
        </table>
        <div class="actions"><a class="btn" href="/admin/items/new">Add content</a></div>
      </>
    ));
  })

  // ---- content
  .get('/items', async (c) => {
    const { db } = c.var.deps;
    const type = c.req.query('type') ?? '';
    const status = c.req.query('status') ?? '';
    const q = (c.req.query('q') ?? '').trim();
    const before = c.req.query('before') ?? '';
    const filters = [isNull(contentItems.ownerUserId), isNull(contentItems.deletedAt)];
    if ((CONTENT_TYPES as readonly string[]).includes(type)) filters.push(eq(contentItems.type, type as ItemRow['type']));
    if (['draft', 'published', 'archived'].includes(status)) filters.push(eq(contentItems.status, status));
    if (z.string().uuid().safeParse(before).success) filters.push(lt(contentItems.id, before));
    if (q) {
      const pattern = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      filters.push(or(ilike(contentItems.originalText, pattern), ilike(contentItems.reference, pattern),
        sql`exists (select 1 from ${contentTranslations} where ${contentTranslations.itemId} = ${contentItems.id} and ${contentTranslations.text} ilike ${pattern})`)!);
    }
    const rows = await db.select().from(contentItems).where(and(...filters)).orderBy(desc(contentItems.id)).limit(51);
    const shown = rows.slice(0, 50);
    const more = rows.length > 50 ? shown[shown.length - 1]!.id : null;
    return page(c, 'Content', (
      <>
        <h1>Content</h1>
        <form class="filters" method="get" action="/admin/items">
          <select name="type"><option value="">All types</option>{CONTENT_TYPES.filter((t) => t !== 'custom').map((t) => <option value={t} selected={t === type}>{t}</option>)}</select>
          <select name="status"><option value="">Any status</option>{['draft', 'published', 'archived'].map((s) => <option value={s} selected={s === status}>{s}</option>)}</select>
          <input name="q" value={q} placeholder="Search text, reference, translation" style="flex:1" />
          <button type="submit" class="secondary">Filter</button>
          <a class="btn" href="/admin/items/new">Add</a>
        </form>
        <table>
          <tr><th>Text</th><th>Type</th><th>Reference</th><th>Status</th><th></th></tr>
          {shown.map((item) => (
            <tr>
              <td class={item.originalLang === 'ar' ? 'ar' : ''} style="max-width:480px">{item.originalText.length > 140 ? `${item.originalText.slice(0, 140)}…` : item.originalText}</td>
              <td>{item.type}</td>
              <td>{item.reference}</td>
              <td><span class={`pill ${item.status}`}>{item.status}</span> {item.verification === 'verified' && <span class="pill verified">verified</span>}</td>
              <td><a href={`/admin/items/${item.id}`}>Edit</a></td>
            </tr>
          ))}
          {shown.length === 0 && <tr><td colspan={5} class="muted">Nothing here yet.</td></tr>}
        </table>
        {more && <div class="actions"><a class="btn secondary" href={`/admin/items?${new URLSearchParams({ type, status, q, before: more })}`}>Older →</a></div>}
      </>
    ));
  })
  .get('/items/new', async (c) => {
    const { db } = c.var.deps;
    const [allSources, allTags] = await Promise.all([db.select().from(sources).where(isNull(sources.deletedAt)).orderBy(asc(sources.title)), db.select().from(tags).where(isNull(tags.deletedAt)).orderBy(asc(tags.slug))]);
    return page(c, 'Add content', <><h1>Add content</h1><ItemForm item={null} translations={[]} itemTagIds={[]} allSources={allSources} allTags={allTags} /></>);
  })
  .get('/items/:id', async (c) => {
    const { db } = c.var.deps;
    const id = c.req.param('id');
    if (!z.string().uuid().safeParse(id).success) return c.notFound();
    const [item] = await db.select().from(contentItems).where(and(eq(contentItems.id, id), isNull(contentItems.ownerUserId), isNull(contentItems.deletedAt)));
    if (!item) return c.notFound();
    const [translations, itemTags, allSources, allTags] = await Promise.all([
      db.select().from(contentTranslations).where(and(eq(contentTranslations.itemId, id), isNull(contentTranslations.deletedAt))),
      db.select().from(contentItemTags).where(eq(contentItemTags.itemId, id)),
      db.select().from(sources).where(isNull(sources.deletedAt)).orderBy(asc(sources.title)),
      db.select().from(tags).where(isNull(tags.deletedAt)).orderBy(asc(tags.slug)),
    ]);
    return page(c, 'Edit content', (
      <>
        <h1>Edit content</h1>
        <ItemForm item={item} translations={translations} itemTagIds={itemTags.map((t) => t.tagId)} allSources={allSources} allTags={allTags} />
        <form method="post" action={`/admin/items/${id}/delete`} style="margin-top:24px"><CsrfField /><button class="danger" type="submit">Delete this item</button></form>
      </>
    ));
  })
  .post('/items', async (c) => saveFromForm(c, null))
  .post('/items/:id', async (c) => saveFromForm(c, c.req.param('id')))
  .post('/items/:id/delete', async (c) => {
    await deleteItems(c.var.deps.db, [c.req.param('id')]);
    return go(c, '/admin/items', { ok: 'Deleted. Apps will remove it on their next sync.' });
  })

  // ---- sources
  .get('/sources', async (c) => {
    const rows = await c.var.deps.db.select().from(sources).where(isNull(sources.deletedAt)).orderBy(asc(sources.title));
    const editing = rows.find((s) => s.id === c.req.query('edit'));
    return page(c, 'Sources', (
      <>
        <h1>Sources</h1>
        <table>
          <tr><th>Title</th><th>Kind</th><th>Licence</th><th></th></tr>
          {rows.map((s) => <tr><td>{s.url ? <a href={s.url} rel="noreferrer">{s.title}</a> : s.title}</td><td>{s.kind}</td><td>{s.license}</td><td><a href={`/admin/sources?edit=${s.id}`}>Edit</a></td></tr>)}
        </table>
        <h1 style="margin-top:24px">{editing ? 'Edit source' : 'Add source'}</h1>
        <form method="post" action={editing ? `/admin/sources/${editing.id}` : '/admin/sources'} class="card">
          <CsrfField />
          <div class="row">
            <div><label>Title</label><input name="title" required value={editing?.title ?? ''} /></div>
            <div><label>Kind</label><select name="kind">{['quran', 'hadith_collection', 'book', 'person', 'website', 'other'].map((k) => <option value={k} selected={editing?.kind === k}>{k}</option>)}</select></div>
            <div><label>Author</label><input name="author" value={editing?.author ?? ''} /></div>
            <div><label>URL</label><input name="url" type="url" value={editing?.url ?? ''} /></div>
            <div><label>Licence</label><input name="license" value={editing?.license ?? ''} /></div>
          </div>
          <label>Notice (attribution text shown with the content)</label><textarea name="notice">{editing?.notice ?? ''}</textarea>
          <div class="actions"><button type="submit">Save</button>{editing && <a class="btn secondary" href="/admin/sources">Cancel</a>}</div>
        </form>
      </>
    ));
  })
  .post('/sources', async (c) => saveSource(c, null))
  .post('/sources/:id', async (c) => saveSource(c, c.req.param('id')))

  // ---- tags
  .get('/tags', async (c) => {
    const rows = await c.var.deps.db.select().from(tags).where(isNull(tags.deletedAt)).orderBy(asc(tags.kind), asc(tags.slug));
    const editing = rows.find((t) => t.id === c.req.query('edit'));
    return page(c, 'Tags', (
      <>
        <h1>Tags</h1>
        <table>
          <tr><th>Slug</th><th>Kind</th><th>English</th><th>Bengali</th><th></th></tr>
          {rows.map((t) => <tr><td>{t.slug}</td><td>{t.kind}</td><td>{t.names.en ?? ''}</td><td>{t.names.bn ?? ''}</td><td><a href={`/admin/tags?edit=${t.id}`}>Edit</a></td></tr>)}
        </table>
        <h1 style="margin-top:24px">{editing ? 'Edit tag' : 'Add tag'}</h1>
        <form method="post" action={editing ? `/admin/tags/${editing.id}` : '/admin/tags'} class="card">
          <CsrfField />
          <div class="row">
            <div><label>Slug (a-z, 0-9, -)</label><input name="slug" required pattern="[a-z0-9-]+" value={editing?.slug ?? ''} /></div>
            <div><label>Kind</label><select name="kind">{['topic', 'mood', 'occasion', 'time'].map((k) => <option value={k} selected={editing?.kind === k}>{k}</option>)}</select></div>
            <div><label>English name</label><input name="name_en" value={editing?.names.en ?? ''} /></div>
            <div><label>Bengali name</label><input name="name_bn" value={editing?.names.bn ?? ''} /></div>
          </div>
          <div class="actions"><button type="submit">Save</button>{editing && <a class="btn secondary" href="/admin/tags">Cancel</a>}</div>
        </form>
      </>
    ));
  })
  .post('/tags', async (c) => saveTag(c, null))
  .post('/tags/:id', async (c) => saveTag(c, c.req.param('id')))

  // ---- users (admins only)
  .get('/users', adminOnly, async (c) => {
    const q = (c.req.query('q') ?? '').trim().toLowerCase();
    const rows = await c.var.deps.db.select().from(users)
      .where(and(isNull(users.deletedAt), q ? ilike(users.email, `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`) : undefined))
      .orderBy(desc(users.createdAt)).limit(100);
    const me = c.get('adminUser').id;
    return page(c, 'Users', (
      <>
        <h1>Users</h1>
        <form class="filters" method="get"><input name="q" value={q} placeholder="Search email" style="flex:1" /><button class="secondary" type="submit">Search</button></form>
        <table>
          <tr><th>Email</th><th>Name</th><th>Joined</th><th>Role</th><th>Status</th><th></th></tr>
          {rows.map((u) => (
            <tr>
              <td>{u.email}</td><td>{u.displayName}</td><td>{u.createdAt.toISOString().slice(0, 10)}</td>
              <td colspan={3}>
                {u.id === me ? <span class="muted">{u.role} · {u.status} (you)</span> : (
                  <form method="post" action={`/admin/users/${u.id}`} style="display:flex;gap:8px;margin:0">
                    <CsrfField />
                    {/* With an admin allowlist, roles grant nothing in the panel: only the account status can change. */}
                    {c.var.deps.config.ADMIN_EMAILS.length === 0
                      ? <select name="role" style="width:auto">{['user', 'editor', 'admin'].map((r) => <option value={r} selected={u.role === r}>{r}</option>)}</select>
                      : <input type="hidden" name="role" value={u.role} />}
                    <select name="status" style="width:auto">{['active', 'disabled'].map((s) => <option value={s} selected={u.status === s}>{s}</option>)}</select>
                    <button class="secondary" type="submit">Save</button>
                  </form>
                )}
              </td>
            </tr>
          ))}
        </table>
      </>
    ));
  })
  .post('/users/:id', adminOnly, async (c) => {
    const id = c.req.param('id');
    if (id === c.get('adminUser').id) return go(c, '/admin/users', { error: 'You cannot change your own role or status.' });
    const body = await c.req.parseBody({ all: true });
    const parsed = z.object({ role: z.enum(['user', 'editor', 'admin']), status: z.enum(['active', 'disabled']) }).safeParse({ role: body.role, status: body.status });
    if (!parsed.success) return go(c, '/admin/users', { error: 'Invalid role or status.' });
    const { db } = c.var.deps;
    await db.update(users).set(parsed.data).where(eq(users.id, id));
    // Disabling ends every session of that account at once.
    if (parsed.data.status === 'disabled') await db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, id), isNull(sessions.revokedAt)));
    return go(c, '/admin/users', { ok: 'Saved.' });
  });

// ---------------------------------------------------------------- form handlers

async function saveFromForm(c: Ctx, id: string | null) {
  const body = await c.req.parseBody({ all: true });
  const tagIds = ([] as unknown[]).concat(body.tagIds ?? []).filter((v): v is string => typeof v === 'string');
  const parsed = itemInput.safeParse({
    type: str(body.type), status: str(body.status), verification: str(body.verification), sourceId: str(body.sourceId) || null,
    reference: str(body.reference), originalText: str(body.originalText), originalLang: str(body.originalLang), attribution: str(body.attribution), grade: str(body.grade),
    tagIds, translations: ADMIN_LANGS.map((lang) => ({ lang, text: str(body[`tr_${lang}`]), translator: str(body[`trby_${lang}`]), verification: str(body[`trv_${lang}`]) || 'unverified' })),
  });
  const back = id ? `/admin/items/${id}` : '/admin/items/new';
  if (!parsed.success) return go(c, back, { error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
  try {
    const saved = await saveItem(c.var.deps.db, id, parsed.data, c.get('adminUser').id);
    return go(c, `/admin/items/${saved}`, { ok: 'Saved.' });
  } catch (error) {
    if (error instanceof ApiError) return go(c, back, { error: error.message });
    throw error;
  }
}

async function saveSource(c: Ctx, id: string | null) {
  const body = await c.req.parseBody({ all: true });
  const parsed = z.object({
    title: z.string().trim().min(1).max(200), kind: z.enum(['quran', 'hadith_collection', 'book', 'person', 'website', 'other']),
    author: z.string().trim().max(200), url: z.union([z.literal(''), z.string().url().max(500)]), license: z.string().trim().max(200), notice: z.string().trim().max(2000),
  }).safeParse({ title: body.title, kind: body.kind, author: str(body.author), url: str(body.url), license: str(body.license), notice: str(body.notice) });
  if (!parsed.success) return go(c, '/admin/sources', { error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
  const { db } = c.var.deps;
  if (id) await db.update(sources).set(parsed.data).where(eq(sources.id, id));
  else await db.insert(sources).values({ id: newId(), ...parsed.data });
  return go(c, '/admin/sources', { ok: 'Saved.' });
}

async function saveTag(c: Ctx, id: string | null) {
  const body = await c.req.parseBody({ all: true });
  const parsed = z.object({ slug: z.string().regex(/^[a-z0-9-]{1,60}$/), kind: z.enum(['topic', 'mood', 'occasion', 'time']), en: z.string().trim().max(80), bn: z.string().trim().max(80) })
    .safeParse({ slug: body.slug, kind: body.kind, en: str(body.name_en), bn: str(body.name_bn) });
  if (!parsed.success) return go(c, '/admin/tags', { error: 'Slug must be lower-case letters, digits and dashes.' });
  const names = Object.fromEntries(Object.entries({ en: parsed.data.en, bn: parsed.data.bn }).filter(([, v]) => v));
  const { db } = c.var.deps;
  const [clash] = await db.select({ id: tags.id }).from(tags).where(eq(tags.slug, parsed.data.slug));
  if (clash && clash.id !== id) return go(c, '/admin/tags', { error: 'That slug is already used.' });
  if (id) await db.update(tags).set({ slug: parsed.data.slug, kind: parsed.data.kind, names }).where(eq(tags.id, id));
  else await db.insert(tags).values({ id: newId(), slug: parsed.data.slug, kind: parsed.data.kind, names });
  return go(c, '/admin/tags', { ok: 'Saved.' });
}
