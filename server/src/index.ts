import { serve } from '@hono/node-server';
import { loadConfig } from './config.js';
import { buildDeps } from './deps.js';
import { createApp } from './app.js';
import { runMigrations } from './db/migrate.js';
import { catalogPath, seed } from './db/seed.js';

try { process.loadEnvFile('.env'); } catch { /* no .env: use the real environment */ }
const config = loadConfig();
await runMigrations(config.DATABASE_URL);
const { deps, close } = buildDeps(config);
// Idempotent: adds bundled verses and starter tags that are missing.
if (catalogPath()) await seed(deps.db);
const app = createApp(deps);

const server = serve({ fetch: app.fetch, port: config.PORT, hostname: process.env.HOST ?? '127.0.0.1' }, (info) => {
  console.log(`noor-server listening on http://${info.address}:${info.port} (admin: /admin)`);
});

const shutdown = () => { server.close(() => { void close().finally(() => process.exit(0)); }); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
