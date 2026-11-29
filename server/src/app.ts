import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { createMiddleware } from 'hono/factory';
import { sql } from 'drizzle-orm';
import type { Deps, Env } from './context.js';
import { ApiError, errorResponse } from './lib/errors.js';
import { authRoutes } from './routes/auth.js';
import { googleFlowRoutes } from './routes/google-flow.js';
import { meRoutes } from './routes/me.js';
import { libraryRoutes } from './routes/library.js';
import { syncRoutes } from './routes/sync.js';
import { eventRoutes } from './routes/events.js';
import { adminRoutes } from './admin/routes.js';
import { publicRoutes } from './routes/public.js';

export const API_VERSION = 1;

export function createApp(deps: Deps) {
  const app = new Hono<Env>();
  app.use(createMiddleware<Env>(async (c, next) => { c.set('deps', deps); await next(); }));
  app.onError(errorResponse);
  app.notFound((c) => c.json({ error: { code: 'not_found', message: 'Not found' } }, 404));

  // Native apps send no Origin; the API is token-based (no cookies), so open CORS is safe for /v1.
  app.use('/v1/*', cors({ origin: '*', allowHeaders: ['Authorization', 'Content-Type'], allowMethods: ['GET', 'POST', 'PATCH', 'DELETE'], maxAge: 600 }));
  app.use('*', bodyLimit({ maxSize: 1024 * 1024, onError: () => { throw new ApiError(413, 'too_large', 'Request body too large'); } }));

  app.get('/health', async (c) => {
    await deps.db.execute(sql`select 1`);
    return c.json({ ok: true, api: API_VERSION });
  });

  app.route('/v1/auth', authRoutes);
  app.route('/v1/auth', googleFlowRoutes);
  app.route('/v1/me', meRoutes);
  app.route('/v1/library', libraryRoutes);
  app.route('/v1/sync', syncRoutes);
  app.route('/v1/events', eventRoutes);
  app.route('/admin', adminRoutes);
  app.route('/', publicRoutes);
  return app;
}
