import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet } from 'jose';
import postgres from 'postgres';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { buildDeps } from '../src/deps.js';
import { googleVerifier } from '../src/auth/google.js';
import { runMigrations } from '../src/db/migrate.js';
import { seed } from '../src/db/seed.js';

export const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://noor@127.0.0.1:54329/noor_test';
export const GOOGLE_CLIENT = 'test-client.apps.googleusercontent.com';

/** Fresh schema, migrations and seed data. */
export async function resetDatabase() {
  const sql = postgres(TEST_DB, { max: 1, onnotice: () => {} });
  await sql`drop schema if exists public cascade`;
  await sql`drop schema if exists drizzle cascade`;
  await sql`create schema public`;
  await sql.end();
  await runMigrations(TEST_DB);
}

/** A fake Google: real RS256 tokens checked by the real verifier against a local key set. */
export async function fakeGoogle() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test', alg: 'RS256' };
  const keys = createLocalJWKSet({ keys: [jwk] });
  const sign = (claims: Record<string, unknown>, options: { aud?: string; iss?: string; expiresIn?: string } = {}) =>
    new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'test' }).setIssuer(options.iss ?? 'https://accounts.google.com')
      .setAudience(options.aud ?? GOOGLE_CLIENT).setIssuedAt().setExpirationTime(options.expiresIn ?? '10m').sign(privateKey);
  return { verifier: googleVerifier([GOOGLE_CLIENT], keys), keys, sign };
}

let ip = 1;

export const GOOGLE_WEB_CLIENT = 'web-client.apps.googleusercontent.com';

export async function makeApp(options: { fetch?: typeof fetch; env?: Record<string, string> } = {}) {
  const google = await fakeGoogle();
  const config = loadConfig({ DATABASE_URL: TEST_DB, JWT_SECRET: 'test-secret-test-secret-test-secret-123', GOOGLE_CLIENT_IDS: GOOGLE_CLIENT, TRUST_PROXY: 'true', ...(options.env ?? {}) } as NodeJS.ProcessEnv);
  const { deps, close } = buildDeps(config, { google: googleVerifier([GOOGLE_CLIENT, GOOGLE_WEB_CLIENT], google.keys), ...(options.fetch ? { fetch: options.fetch } : {}) });
  await seed(deps.db);
  const app = createApp(deps);
  const call = async (method: string, path: string, options: { token?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
    // Each call from its own address unless a test sets one, so per-IP limits do not leak between tests.
    const headers: Record<string, string> = { 'x-forwarded-for': `10.0.${(ip >> 8) & 255}.${ip++ & 255}`, ...(options.headers ?? {}) };
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    const res = await app.request(path, { method, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body) });
    const text = await res.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    return { status: res.status, json, headers: res.headers, text };
  };
  return { app, deps, close, google, call };
}

let counter = 0;
export const uniqueEmail = (prefix = 'user') => `${prefix}${Date.now()}${counter++}@example.com`;

export async function register(call: Awaited<ReturnType<typeof makeApp>>['call'], email = uniqueEmail()) {
  const res = await call('POST', '/v1/auth/register', { body: { email, password: 'correct horse battery', device: { platform: 'windows', name: 'Test PC', appVersion: '0.1.0' } } });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${res.text}`);
  return { email, ...res.json } as { email: string; user: any; accessToken: string; refreshToken: string; deviceId: string };
}
