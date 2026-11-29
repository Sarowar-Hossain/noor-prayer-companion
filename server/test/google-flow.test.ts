import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { GOOGLE_WEB_CLIENT, makeApp, resetDatabase, uniqueEmail } from './helpers.js';

let t: Awaited<ReturnType<typeof makeApp>>;
/** What the fake Google token endpoint answers next. */
let nextIdToken: string | null = null;
const seenBodies: URLSearchParams[] = [];

beforeAll(async () => {
  await resetDatabase();
  const fakeFetch: typeof fetch = async (input, init) => {
    expect(String(input)).toBe('https://oauth2.googleapis.com/token');
    seenBodies.push(new URLSearchParams(String(init?.body)));
    if (!nextIdToken) return new Response('{"error":"invalid_grant"}', { status: 400 });
    return new Response(JSON.stringify({ id_token: nextIdToken }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  t = await makeApp({
    fetch: fakeFetch,
    env: { GOOGLE_WEB_CLIENT_ID: GOOGLE_WEB_CLIENT, GOOGLE_WEB_CLIENT_SECRET: 'web-secret', PUBLIC_URL: 'https://api.noor.test' },
  });
});
afterAll(async () => { await t.close(); });

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};

async function start(port = 53123, state = 'client-state-123') {
  const { verifier, challenge } = pkce();
  const res = await t.app.request(`/v1/auth/google/start?port=${port}&state=${state}&challenge=${challenge}`);
  expect(res.status).toBe(302);
  const google = new URL(res.headers.get('location')!);
  return { verifier, google, signedState: google.searchParams.get('state')! };
}

async function callback(query: string) {
  const res = await t.app.request(`/v1/auth/google/callback?${query}`, { headers: { 'x-forwarded-for': '10.7.7.7' } });
  return { status: res.status, location: res.headers.get('location') ?? '' };
}

describe('desktop Google sign-in (browser + loopback + PKCE)', () => {
  it('sends the user to Google with our web client and callback', async () => {
    const { google } = await start();
    expect(google.origin + google.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(google.searchParams.get('client_id')).toBe(GOOGLE_WEB_CLIENT);
    expect(google.searchParams.get('redirect_uri')).toBe('https://api.noor.test/v1/auth/google/callback');
    expect(google.searchParams.get('scope')).toBe('openid email profile');
  });

  it('completes: callback -> loopback code -> exchange with the verifier', async () => {
    const email = uniqueEmail('flow');
    nextIdToken = await t.google.sign({ sub: `flow-${email}`, email, email_verified: true, name: 'Flow' }, { aud: GOOGLE_WEB_CLIENT });
    const { verifier, signedState } = await start(53123, 'abcDEF123_-');
    const cb = await callback(`code=google-code&state=${encodeURIComponent(signedState)}`);
    expect(cb.status).toBe(302);
    const back = new URL(cb.location);
    expect(back.origin).toBe('http://127.0.0.1:53123');
    expect(back.searchParams.get('state')).toBe('abcDEF123_-');
    expect(seenBodies.at(-1)?.get('client_secret')).toBe('web-secret');
    const code = back.searchParams.get('code')!;

    // Wrong verifier: refused (and the code is now spent).
    const wrong = await t.call('POST', '/v1/auth/exchange', { body: { code, verifier: pkce().verifier } });
    expect(wrong.status).toBe(401);
    const again = await t.call('POST', '/v1/auth/exchange', { body: { code, verifier } });
    expect(again.status).toBe(401);

    // A fresh round with the right verifier signs in.
    const second = await start(53124, 'second-state');
    const cb2 = await callback(`code=google-code-2&state=${encodeURIComponent(second.signedState)}`);
    const code2 = new URL(cb2.location).searchParams.get('code')!;
    const ok = await t.call('POST', '/v1/auth/exchange', { body: { code: code2, verifier: second.verifier, device: { platform: 'windows' } } });
    expect(ok.status).toBe(200);
    expect(ok.json.user.email).toBe(email);
    expect(ok.json.refreshToken).toBeTruthy();
    // Single use.
    expect((await t.call('POST', '/v1/auth/exchange', { body: { code: code2, verifier: second.verifier } })).status).toBe(401);
  });

  it('reports a cancelled or failed Google step back to the app', async () => {
    const { signedState } = await start(53125, 'cancelled-state');
    const cancelled = new URL((await callback(`error=access_denied&state=${encodeURIComponent(signedState)}`)).location);
    expect(cancelled.searchParams.get('error')).toBe('access_denied');
    nextIdToken = null;
    const failed = new URL((await callback(`code=bad&state=${encodeURIComponent(signedState)}`)).location);
    expect(failed.searchParams.get('error')).toBe('google_failed');
  });

  it('rejects a forged or tampered state', async () => {
    const { signedState } = await start();
    const [payload] = signedState.split('.');
    const forged = Buffer.from(JSON.stringify({ p: 1, s: 'evil-state', c: 'x'.repeat(43), e: Date.now() + 60_000 })).toString('base64url');
    expect((await callback(`code=x&state=${forged}.${signedState.split('.')[1]}`)).status).toBe(400);
    expect((await callback(`code=x&state=${payload}.AAAA`)).status).toBe(400);
  });

  it('says so when Google is not configured', async () => {
    const plain = await makeApp();
    const res = await plain.call('GET', `/v1/auth/google/start?port=50000&state=abcdefgh&challenge=${pkce().challenge}`);
    expect(res.status).toBe(503);
    expect(res.json.error.code).toBe('google_not_configured');
    await plain.close();
  });
});
