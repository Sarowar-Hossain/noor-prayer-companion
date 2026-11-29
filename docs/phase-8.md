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

### Finished on 2026-11-29

- DNS `noor-api` → `104.223.119.209` (added by the owner); Traefik issued a Let's Encrypt certificate after a redeploy; the sslip.io test domain was removed.
- Google Cloud project **Noor Prayer Compani…** (`perfect-precept-516213-c9`, separate from SupplyTrack): Google Auth Platform with app name "Noor Prayer Companion", external audience, home `https://noor-api.saeedglobalservices.com/`, privacy `/privacy`, terms `/terms`, authorized domain `saeedglobalservices.com`; **published to production** (only openid/email/profile scopes, so no Google review). The owner ticked the Google API Services User Data Policy agreement.
- OAuth client "Noor server (desktop sign-in)", type Web application, redirect `https://noor-api.saeedglobalservices.com/v1/auth/google/callback`. Id and secret went into Coolify (`GOOGLE_WEB_CLIENT_ID`, `GOOGLE_WEB_CLIENT_SECRET`) through the clipboard; the secret was never written down. `/v1/auth/google/start` now redirects to Google with this client.
- Public pages `/`, `/privacy`, `/terms` added to the server (required by Google); `CONTACT_EMAIL` is set in Coolify.
- Admin account created in the Coolify terminal for the owner's Google address; the generated password is in `server/.dev/prod-admin.txt` (gitignored) until the owner moves it to a password manager.
- Phase-8 desktop app installed on the owner's PC (silent install exit 0, settings, prayer history and autostart kept, backup in the session scratchpad); it opens on the sign-in screen until the owner signs in.

- Admin panel restricted to the owner: `ADMIN_EMAILS=sarowar.csc@gmail.com` in Coolify. Only listed addresses with the admin role may use `/admin`; any other account is refused whatever its role (roles can no longer be handed out in the panel). The owner signs in with **Google** (`/admin/google` → Google → shared callback; a short-lived cookie ties the round trip to the browser that started it) or, as a fallback where Google is blocked, with the admin password. Google sign-in keeps the password. Server tests: 35.

Remaining optional: Coolify database backups, automatic deploy on push (today: Coolify → Redeploy).

## Signed-in user in the dashboard (2026-11-29)

- **Sidebar card** (`SidebarAccount.tsx`, replaces the old "Local & private / No account required" note): avatar or initials, name, email and a sync state (Synced / Syncing… / Offline / Sync problem). The card opens the Account page; the small button beside it opens a menu (Account, Sync now, Sign out) with arrow keys, Escape (closes only the menu, not the mobile navigation behind it), outside click, and `aria-haspopup`/`aria-expanded`. The mobile menu's focus trap now cycles through the controls Tab can reach (items with `tabindex="-1"` are skipped). Only offline and sync problems are announced to screen readers.
- **Avatar** (`UserAvatar.tsx`): the Google picture when `avatarUrl` is an https `*.googleusercontent.com` address, else (or if it fails to load) the initials (first and last word for Latin names, first letter for Bengali and other scripts, never cutting a letter apart). The app's CSP gained `img-src 'self' https://*.googleusercontent.com` (nothing else); the image is requested with `referrerpolicy="no-referrer"`.
- Top bar: "Offline calculation ready" with a crossed-out Wi-Fi icon read like a connection status; it now says "Calculated on this PC" (calculator icon). Overview greets "Assalamu alaikum, <first name>". The Account page shows the large avatar, name and email. Onboarding no longer says "No account is needed".
- Bengali names: no letter-spacing, `lang="bn"` on the name, `dir="auto"`; long names and emails end in "…" (full text in the tooltip) and wrap on the Account page.
- **Switching accounts on one PC** (bug found while reviewing): signing out cleared only the signed-in account's sync cache, and the previous person's taskbar messages stayed in the PC's settings, so the next account's first sync would have uploaded them. Now sign-out clears every sync cache, and when a different account than the list's owner (`noor.sync.owner`) signs in, the taskbar list starts from the fresh-install list (bundled verses + prayer countdown) before the first sync. The same account signing in again keeps its messages. The sync status ("Synced") also starts over for each account.
- The stored account is written one save at a time (a slower save with an older single-use refresh token can no longer overwrite a newer one), and the name, picture and role are refreshed from `/v1/me` at each start, so a change made on another device shows up here.
- Checked, no change needed: General Settings text (already about the account), the widget and the reminder card window (outside the sign-in gate, no account shown).
- Tests: UI unit tests 58 (7 new), Playwright 54 (11 new in `tests/account-ui.spec.ts`; the Tab-order and mobile-menu tests were updated for the card).

## Not done yet

- No email sending yet, so no email verification or password reset.
- AI tables (embeddings with pgvector, recommendations) are designed, not created.
- A real Google sign-in from the desktop app has not been clicked through by Claude (that needs the owner's own consent on Google's screen); every server step up to Google's page was checked.
