# Phase 8: Backend, database and admin panel

Decision record: `adr/0004-backend-and-database.md`. Code and run instructions: `server/README.md`.

## Owner's decisions (2026-11-29)

- Quotes, reminders and future features get a backend database built to grow (new features, scale, mobile app, AI).
- Sign-in is required, with Google or email + password.
- Build and test locally first; deploy to the owner's VPS later.
- A simple admin panel for adding content.

## What was built

- `server/`: Node 22 + TypeScript + Hono API, PostgreSQL 17 via Drizzle, three migrations.
- Schema: users, sign-in identities, devices, sessions, one-time tokens; library (sources, content items of type ayah/hadith/dua/dhikr/quote/custom, translations per language, tags, collections); user data (item states = playlist/favourite/hidden, per-feature settings documents, timed reminders); opt-in interaction events for later AI ranking.
- Sync: one global version per row, tombstones, paged delta pull, push with conflict check; versions become visible in commit order.
- Auth: argon2id passwords, 15-minute JWT access tokens, single-use 60-day refresh tokens with theft detection, rate limits, Google ID-token sign-in, desktop Google flow (browser + loopback + PKCE, no secret in the app), account linking with pre-hijack defence, session list and remote sign-out, account deletion.
- Admin panel (`/admin`): overview, content with Bengali/English translations and tags, sources, tags, users (admins). Ayat/hadith publish only when verified, sourced and referenced. CSRF tokens, strict CSP, httpOnly SameSite=Strict cookie.
- Seed: the desktop app's 7 verified Tanzil verses and 12 starter tags (idempotent, runs on start).
- Deploy files: `Dockerfile`, `docker-compose.yml` (API + pgvector/PostgreSQL 17).

## Verification

| Check | Result |
|---|---|
| `tsc --noEmit` (TypeScript 7) | clean |
| `vitest` against a real PostgreSQL 17 test database | 29 pass: register/login/refresh/logout, token reuse revokes the login, rate limit, Google token checks (audience, issuer, unverified email), account linking, library list/search/paging/tags, sync paging without gaps, privacy between users, conflicts, tombstones, rejected foreign rows, events opt-in/opt-out, account deletion; admin role gate, CSRF, publish rule, archive → tombstone to apps, user disable ends sessions, HTML escaping; desktop Google flow, forged state, single-use code, wrong PKCE verifier |
| Dev server + browser | admin sign-in, overview, content list (7 verses), add form render correctly |
| `npm run build` then `node dist/index.js` | health ok, admin redirects to sign-in, API refuses without token |

Two real bugs were found by the tests and fixed: the refresh-token theft response was rolled back with the rejected request, and `X-Forwarded-For` was trusted without a proxy (now `TRUST_PROXY`).

## Desktop app connected (same phase)

- **Sign-in required**: the dashboard shows a sign-in screen (email + password, create account, Google) until signed in. The widget, tray, adhan scheduler and taskbar overlay keep running regardless, so prayer reminders never depend on the account. Offline, a saved sign-in still opens the dashboard.
- **Saved sign-in**: `account-v1.bin` in the app data folder, encrypted with Windows DPAPI for the current Windows user (`src-tauri/src/account.rs`); only the 15-minute access token is in webview memory.
- **Google on desktop**: loopback listener on 127.0.0.1 (random port, 5-minute limit), browser opens only the server's `/v1/auth/google/start`, PKCE verifier never leaves the app.
- **Sync of the taskbar list** (`src/lib/reminder-sync.ts`, `src/services/sync.ts`): custom messages, library items, bundled verses that exist in the server library, order, enabled and starred flags, rotation options and the prayer line. Three-way merge per message; on first sync of a PC into an existing account the account's list wins and the PC's own messages are added. Screens, current message, pause/hide/snooze stay per PC. Runs at start, every 5 minutes, 3 s after an edit and when the window regains focus. Old `c-…` ids are renamed to UUIDs.
- **Library tab** on the Taskbar Reminder page: browse/search the server library by type and add an item. A library item shows the translation in the interface language when allowed (for ayat and hadith only a translation an editor marked checked), else the original; the small line is the reference or attribution. Bundled verses are added as verses.
- **New taskbar item kind `library`** (Rust + TS): up to 1000 characters (scrolls), reference up to 120.
- **Account page**: profile name, "learn from how I use reminders" opt-in (off by default; turning it off deletes recorded events), sync status and Sync now, signed-in devices with remote sign-out, sign out, delete account.
- Admin: each translation has a "Translation checked" field.
- Production server address built into release builds: `https://noor-api.saeedglobalservices.com` (CSP `connect-src` allows it and the local dev server).

### Desktop verification

| Check | Result |
|---|---|
| Rust tests | 83 pass (DPAPI round trip and tamper, loopback callback/timeout/cancel, URL allow-list, library item validation and view) |
| UI unit tests, lint, `tsc` | 51 pass (8 new sync tests), clean |
| Playwright | 43 pass (6 new: sign-in errors, register field errors, session ended, account page, library add + push); all older specs run signed in against a fake server |
| Real app (diagnostic build) + local server | registered from the app; 7 existing Bengali messages uploaded with new UUIDs, list and settings on the server; account file encrypted (no readable token); a change made from a simulated phone (favourite + new message) appeared in the app; a library quote added from the Library tab showed its Bengali translation on the taskbar with "— Noor test"; server stopped → app reloads signed in and shows "Offline"; sign out removes the file and revokes the server session; Google button explains that Google is not set up |

## Deployment (VPS, Coolify v4.7)

- Coolify project **Noor**, environment `production`, on the owner's VPS (`104.223.119.209`, Traefik).
- Database **noor-db**: image `pgvector/pgvector:pg17`, user and database `noor`, generated password, **private** (no public port).
- Application: public GitHub repo `Sarowar-Hossain/noor-prayer-companion`, branch `main`, build pack Dockerfile `server/Dockerfile`, base directory `/`, port 8787. First deploy: commit `798edbd`, image built, container healthy (Dockerfile healthcheck), migrations and seed ran on start.
- Environment variables (values only in Coolify): `DATABASE_URL` (internal URL copied from noor-db), `JWT_SECRET` (48 random bytes, generated on the PC and pasted via clipboard, never written down), `PUBLIC_URL=https://noor-api.saeedglobalservices.com`, `TRUST_PROXY=true`, `HOST=0.0.0.0`, `PORT=8787`, empty `GOOGLE_*`.
- Domains: `https://noor-api.saeedglobalservices.com` (HTTP→HTTPS redirect) and a temporary test address `http://uwyxw58ibg5a1xipsy3gcn56.104.223.119.209.sslip.io`, where `/health` answered `{"ok":true,"api":1}` and `/admin` redirected to sign-in.

### Owner's steps to finish

1. **DNS**: add an `A` record `noor-api` → `104.223.119.209` for `saeedglobalservices.com` (the same address as `admin.saeedglobalservices.com`). Traefik then gets the HTTPS certificate by itself.
2. **Admin account**: Coolify → Noor → the application → Terminal, run `node dist/cli/create-admin.js you@example.com` (prints a generated password once; `NOOR_ADMIN_PASSWORD=... node dist/cli/create-admin.js ...` sets your own).
3. When `https://noor-api.saeedglobalservices.com/health` works, remove the sslip.io domain in Coolify (Domains).
4. Install the phase-8 desktop installer (`app/src-tauri/target-phase-8/release/bundle/nsis/`) only after step 1, because the dashboard needs the server for the first sign-in.
5. Optional: Coolify → noor-db → Backups (S3 or local schedule); GitHub webhook or "auto deploy" for pushes (today a deploy is manual: Coolify → Deploy).
6. Google sign-in: create an OAuth client (type Web application, redirect `https://noor-api.saeedglobalservices.com/v1/auth/google/callback`), put id/secret into `GOOGLE_WEB_CLIENT_ID` / `GOOGLE_WEB_CLIENT_SECRET` in Coolify, redeploy.

## Not done yet

- DNS record, admin account and Google client (owner's steps above).
- No email sending yet, so no email verification or password reset.
- AI tables (embeddings with pgvector, recommendations) are designed, not created.
- The installed app on this PC is still the phase-7 build.
