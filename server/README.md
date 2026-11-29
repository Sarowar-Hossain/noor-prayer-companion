# Noor server

API, database and admin panel for Noor's content (ayat, hadith, duas, sayings, users' own messages), accounts and sync. Design: [`docs/adr/0004-backend-and-database.md`](../docs/adr/0004-backend-and-database.md).

Node 22 · TypeScript · Hono · PostgreSQL 17 · Drizzle · zod · argon2id · jose.

## Run locally (Windows)

```powershell
cd server
npm install
npm run db:dev-start          # private Postgres cluster in server/.dev on 127.0.0.1:54329 (uses the installed PostgreSQL 17 binaries)
copy .env.example .env        # then set JWT_SECRET (see the comment in the file)
npm run admin:create -- you@example.com   # prints a generated password once
npm run dev                   # http://127.0.0.1:8787  (admin panel: /admin)
```

The server applies migrations and the idempotent seed (bundled verified verses + starter tags) on every start. `npm run db:dev-stop` stops the dev database. `PG_BIN` overrides the PostgreSQL binary folder.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | API with reload |
| `npm test` | 35 API/admin/Google-flow tests against `noor_test` (dev database must be running) |
| `npm run typecheck` / `npm run build` | `tsc` check / build to `dist/` |
| `npm run db:generate` | new migration from `src/db/schema.ts` (review the SQL before committing) |
| `npm run db:migrate` / `npm run db:seed` | apply migrations / seed by hand |
| `npm run admin:create -- <email>` | create or promote an admin (`NOOR_ADMIN_PASSWORD` sets the password) |

## API (v1)

All `/v1` routes except auth need `Authorization: Bearer <accessToken>`. Errors are `{ "error": { "code", "message", "details"? } }`.

| Route | Purpose |
|---|---|
| `POST /v1/auth/register` · `login` | email + password → `{ user, accessToken (15 min), refreshToken (60 days, single use), deviceId }` |
| `POST /v1/auth/google` | Google ID token (mobile) → tokens |
| `GET /v1/auth/google/start` · `/callback`, `POST /v1/auth/exchange` | desktop Google sign-in (browser + loopback + PKCE) |
| `POST /v1/auth/refresh` · `logout` | rotate tokens / end this login |
| `GET/PATCH/DELETE /v1/me`, `GET /v1/me/sessions`, `DELETE /v1/me/sessions/:id` | profile, personalization opt-in, signed-in devices, delete account |
| `GET /v1/library/items?type&tag&q&cursor&limit`, `/items/:id`, `/tags`, `/collections[/:slug]` | browse the published library |
| `GET /v1/sync?since&limit`, `POST /v1/sync` | delta pull (library + own rows, tombstones) / push own rows with `baseVersion` conflict check |
| `POST /v1/events` | interaction events, stored only if the user opted in |
| `GET /health` | liveness + DB check |

## Admin panel

`/admin` (sign in with Google or the admin password; with `ADMIN_EMAILS` set only those addresses may use it): overview, content (add/edit/archive/delete, Bengali and English translations, tags, source), sources, tags, users (admins only: role, disable). An ayah or hadith can only be published when verified, sourced and referenced. Plain HTML forms, CSRF-protected, cookie session (12 h).

## Deploy (VPS)

```bash
cd server
cp .env.example .env   # JWT_SECRET, POSTGRES_PASSWORD, PUBLIC_URL=https://..., Google ids
docker compose up -d --build
docker compose exec api node dist/cli/create-admin.js you@example.com
```

Put Caddy or nginx with HTTPS in front of `127.0.0.1:8787`. Back up the `pgdata` volume (`pg_dump`). The compose file uses the pgvector image so the AI phase needs no database change. **Not yet tried:** the Docker build (Docker was not running on the development PC).

## Google sign-in setup

In Google Cloud Console → Credentials, create an OAuth client of type **Web application** with redirect URI `<PUBLIC_URL>/v1/auth/google/callback`; put its id/secret in `GOOGLE_WEB_CLIENT_ID` / `GOOGLE_WEB_CLIENT_SECRET`. Mobile clients (Android/iOS) later go in `GOOGLE_CLIENT_IDS`. Google is not reachable from mainland China without a VPN; email + password works everywhere.
