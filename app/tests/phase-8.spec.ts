import { expect, test, type Page, type Route } from './fixtures/test'
import { defaultSettings } from '../src/types/settings'

const API = 'http://127.0.0.1:4999'
const USER = { id: '0198f0c2-0000-7000-8000-00000000test', email: 'tester@example.com', emailVerified: true, displayName: 'Tester', avatarUrl: null, locale: 'en', role: 'user', personalization: false, createdAt: '2026-11-29T00:00:00.000Z' }
const tokens = (user = USER) => ({ user, accessToken: 'access', accessTokenExpiresIn: 900, refreshToken: `refresh-${Math.random()}`, deviceId: null })

type Handler = (route: Route, body: unknown) => Promise<void> | void
const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: body === null ? '' : JSON.stringify(body) })

/** A fake Noor server (unlisted routes answer 404), with onboarding already done. */
async function mockApi(page: Page, handlers: Record<string, Handler> = {}) {
  await page.addInitScript(settings => { localStorage.setItem('noor.settings.v1', JSON.stringify(settings)) }, { ...defaultSettings, onboardingSeen: true, taskbarReminder: { ...defaultSettings.taskbarReminder, tipDismissed: true } })
  const calls: string[] = []
  const defaults: Record<string, Handler> = {
    'POST /v1/auth/refresh': route => json(route, 200, tokens()),
    'GET /v1/sync': route => json(route, 200, { changes: [], next: 0, hasMore: false }),
    'POST /v1/sync': route => json(route, 200, { applied: [], conflicts: [], rejected: [] }),
    'GET /v1/me': route => json(route, 200, { user: USER, providers: ['password'] }),
    'GET /v1/me/sessions': route => json(route, 200, { sessions: [{ id: 's1', current: true, lastUsedAt: '2026-11-29T10:00:00.000Z', device: { platform: 'windows', name: 'Windows PC', appVersion: '0.1.0' } }] }),
    'POST /v1/auth/logout': route => json(route, 204, null),
  }
  await page.route(`${API}/**`, async route => {
    const request = route.request()
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PATCH, DELETE' } })
      return
    }
    const path = new URL(request.url()).pathname
    const key = `${request.method()} ${path}`
    calls.push(key)
    const handler = handlers[key] ?? defaults[key]
    if (!handler) { await json(route, 404, { error: { code: 'not_found', message: 'Not found' } }); return }
    await handler(route, request.postDataJSON())
  })
  return calls
}

test.describe('signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('the dashboard needs a sign-in, and a wrong password is explained', async ({ page }) => {
    await mockApi(page, {
      'POST /v1/auth/login': (route, body) => {
        const { password } = body as { password: string }
        return password === 'right password'
          ? json(route, 200, tokens())
          : json(route, 401, { error: { code: 'invalid_credentials', message: 'Email or password is incorrect.' } })
      },
    })
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Sign in to Noor' })).toBeVisible()
    await expect(page.getByRole('navigation')).toHaveCount(0)
    await page.getByLabel('Email').fill('tester@example.com')
    await page.getByLabel('Password').fill('wrong password')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByRole('alert')).toHaveText('Email or password is incorrect.')
    await page.getByLabel('Password').fill('right password')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByRole('link', { name: 'Account' })).toBeVisible()
  })

  test('creating an account shows the server’s field messages', async ({ page }) => {
    let sent: Record<string, unknown> = {}
    await mockApi(page, {
      'POST /v1/auth/register': (route, body) => {
        sent = body as Record<string, unknown>
        return json(route, 400, { error: { code: 'invalid_input', message: 'Some fields are invalid', details: [{ path: 'password', message: 'Password must be at least 8 characters' }] } })
      },
    })
    await page.goto('/')
    await page.getByRole('button', { name: 'Create an account' }).click()
    await expect(page.getByRole('heading', { name: 'Create your Noor account' })).toBeVisible()
    await page.getByLabel('Name').fill('Amina')
    await page.getByLabel('Email').fill('amina@example.com')
    await page.getByLabel('Password').fill('short')
    await page.getByRole('button', { name: 'Create account' }).click()
    await expect(page.getByRole('alert')).toHaveText('Password must be at least 8 characters')
    expect(sent).toMatchObject({ email: 'amina@example.com', displayName: 'Amina', device: { platform: 'windows' } })
  })

  test('Google sign-in is offered only in the Windows app', async ({ page }) => {
    await mockApi(page)
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeDisabled()
  })
})

test('an ended session returns to the sign-in screen with a reason', async ({ page }) => {
  await mockApi(page, { 'POST /v1/auth/refresh': route => json(route, 401, { error: { code: 'unauthorized', message: 'Session expired. Please sign in again.' } }) })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Sign in to Noor' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Your session ended' })).toBeVisible()
})

test('the account page shows the profile and devices, and signs out', async ({ page }) => {
  const calls = await mockApi(page)
  await page.goto('/#/account')
  await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Profile' }).getByText('tester@example.com')).toBeVisible()
  await expect(page.getByText('Windows PC (this PC)')).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Learn from how I use reminders' })).not.toBeChecked()
  await expect(page.getByRole('button', { name: 'Delete' })).toBeDisabled()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Sign in to Noor' })).toBeVisible()
  expect(calls).toContain('POST /v1/auth/logout')
})

test('library items can be added to the taskbar list and are pushed to the account', async ({ page }) => {
  const pushed: unknown[] = []
  await mockApi(page, {
    'GET /v1/library/items': route => json(route, 200, {
      nextCursor: null,
      items: [{
        id: '0198f0c2-0000-7000-8000-00000000bbbb', type: 'quote', status: 'published', verification: 'unverified', reference: '', ref: {},
        originalText: 'Patience is beautiful.', originalLang: 'en', attribution: 'A scholar', grade: '', tagIds: [],
        translations: [{ lang: 'bn', text: 'ধৈর্যই সুন্দর।', translator: 'Noor', verification: 'unverified' }], source: null,
      }],
    }),
    'POST /v1/sync': (route, body) => { pushed.push(body); return json(route, 200, { applied: [], conflicts: [], rejected: [] }) },
  })
  await page.goto('/#/reminder')
  await page.getByRole('tab', { name: 'Library' }).click()
  await expect(page.getByText('Patience is beautiful.', { exact: true })).toBeVisible()
  await expect(page.getByText('Taskbar shows: Patience is beautiful.')).toBeVisible()
  await page.getByRole('button', { name: 'Add to taskbar' }).click()
  await expect(page.getByRole('button', { name: 'In your list' })).toBeDisabled()
  await page.getByRole('tab', { name: 'Messages' }).click()
  await expect(page.getByText('— A scholar · From the Noor library')).toBeVisible()
  // The edit is synced a moment later.
  await expect.poll(() => JSON.stringify(pushed), { timeout: 10_000 }).toContain('0198f0c2-0000-7000-8000-00000000bbbb')
})
