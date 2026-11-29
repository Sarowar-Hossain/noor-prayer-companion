// The signed-in user in the dashboard: sidebar card and menu, greeting, avatar, profile changes, switching accounts.
import { expect, test, API, type Page, type Route } from './fixtures/test'
import { defaultSettings } from '../src/types/settings'

const USER = { id: '0198f0c2-0000-7000-8000-00000000test', email: 'tester@example.com', emailVerified: true, displayName: 'Tester', avatarUrl: null as string | null, locale: 'en', role: 'user', personalization: false, createdAt: '2026-11-29T00:00:00.000Z' }
type User = typeof USER

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PATCH, DELETE' }
const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', headers: cors, body: body === null ? '' : JSON.stringify(body) })
// A 1×1 transparent PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')

/** Replaces the stored sign-in (the first load only) and skips onboarding. */
async function signInAs(page: Page, user: Partial<User>, settings: Record<string, unknown> = {}) {
  const account = { serverUrl: API, refreshToken: 'test-refresh-token-not-real', deviceId: null, user: { ...USER, ...user } }
  await page.addInitScript(({ account, settings }) => {
    if (sessionStorage.getItem('seeded')) return
    sessionStorage.setItem('seeded', '1')
    localStorage.setItem('noor.account.preview', JSON.stringify(account))
    localStorage.setItem('noor.settings.v1', JSON.stringify(settings))
  }, { account, settings: { ...defaultSettings, onboardingSeen: true, taskbarReminder: { ...defaultSettings.taskbarReminder, tipDismissed: true }, ...settings } })
}

const card = (page: Page) => page.locator('.sidebar-foot')

test('the sidebar shows who is signed in instead of the old "no account" note', async ({ page }) => {
  await signInAs(page, {})
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()
  const link = page.getByRole('link', { name: /^Signed in as Tester, tester@example.com/ })
  await expect(link).toBeVisible()
  await expect(card(page)).toContainText('Tester')
  await expect(card(page)).toContainText('tester@example.com')
  await expect(card(page).locator('.user-avatar')).toHaveText('T')
  await expect(card(page)).toContainText('Synced')
  await expect(page.getByText('No account required')).toHaveCount(0)
  await expect(page.getByText('Local & private')).toHaveCount(0)
  // The top bar says where prayer times come from, not that the app is offline.
  await expect(page.getByText('Calculated on this PC')).toBeVisible()
  await expect(page.getByText('Offline calculation ready')).toHaveCount(0)
  await expect(page.getByText('Assalamu alaikum, Tester')).toBeVisible()
  await link.click()
  await expect(page.getByRole('heading', { name: 'Account', exact: true })).toBeVisible()
  await expect(link).toHaveAttribute('aria-current', 'page')
})

test('the account menu works with the keyboard: arrows, Escape, Sync now, Sign out', async ({ page }) => {
  const calls: string[] = []
  await signInAs(page, {})
  await page.route(`${API}/v1/**`, async route => {
    const request = route.request()
    calls.push(`${request.method()} ${new URL(request.url()).pathname}`)
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth/logout') { await json(route, 204, null); return }
    await route.fallback()
  })
  await page.goto('/')
  const trigger = page.getByRole('button', { name: 'Account menu' })
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await trigger.focus()
  await page.keyboard.press('Enter')
  const menu = page.getByRole('menu', { name: 'Account menu' })
  await expect(menu).toBeVisible()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expect(menu.getByRole('menuitem', { name: 'Account' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitem', { name: 'Sync now' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitem', { name: 'Sign out' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitem', { name: 'Account' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(trigger).toBeFocused()

  // Sync now asks the server for changes again.
  await expect.poll(() => calls.filter(call => call === 'GET /v1/sync').length).toBeGreaterThan(0)
  const before = calls.filter(call => call === 'GET /v1/sync').length
  await trigger.click()
  await menu.getByRole('menuitem', { name: 'Sync now' }).click()
  await expect(menu).toHaveCount(0)
  await expect.poll(() => calls.filter(call => call === 'GET /v1/sync').length).toBeGreaterThan(before)

  // A click outside closes it, Account opens the page, Sign out ends the session.
  await trigger.click()
  await page.locator('.content').click({ position: { x: 5, y: 5 } })
  await expect(menu).toHaveCount(0)
  await trigger.click()
  await menu.getByRole('menuitem', { name: 'Account' }).click()
  await expect(page.getByRole('heading', { name: 'Account', exact: true })).toBeVisible()
  await trigger.click()
  await menu.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Sign in to Noor' })).toBeVisible()
  expect(calls).toContain('POST /v1/auth/logout')
})

test('mobile: the account card lives in the navigation menu and Escape closes the account menu first', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await signInAs(page, {})
  await page.goto('/')
  await page.getByRole('button', { name: 'Open navigation' }).click()
  const nav = page.getByRole('dialog', { name: 'Navigation menu' })
  await expect(nav.getByRole('link', { name: /^Signed in as Tester/ })).toBeVisible()
  const trigger = nav.getByRole('button', { name: 'Account menu' })
  await trigger.click()
  const menu = nav.getByRole('menu', { name: 'Account menu' })
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(nav).toBeVisible()
  await expect(trigger).toBeFocused()
  // The focus trap still wraps: Tab from the last control (the menu button) returns to the close button.
  await page.keyboard.press('Tab')
  await expect(nav.getByRole('button', { name: 'Close navigation' })).toBeFocused()
  // Choosing Account from the menu closes the navigation and lands on the page.
  await trigger.click()
  await menu.getByRole('menuitem', { name: 'Account' }).click()
  await expect(nav).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Account', exact: true })).toBeVisible()
  await expect(page.locator('#main-content')).toBeFocused()
})

test('a changed name shows in the sidebar, the greeting and the account page at once', async ({ page }) => {
  await signInAs(page, {})
  await page.route(`${API}/v1/me`, async route => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as { displayName: string }
      await json(route, 200, { user: { ...USER, displayName: body.displayName } })
    } else await route.fallback()
  })
  await page.goto('/#/account')
  await page.getByLabel('Name', { exact: true }).fill('সারোয়ার হোসেন')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(card(page).locator('strong')).toHaveText('সারোয়ার হোসেন')
  await expect(card(page).locator('strong')).toHaveAttribute('lang', 'bn')
  await expect(card(page).locator('.user-avatar')).toHaveText('সা')
  await expect(page.getByRole('region', { name: 'Profile' }).locator('strong').first()).toHaveText('সারোয়ার হোসেন')
  await page.getByRole('link', { name: 'Overview', exact: true }).click()
  await expect(page.getByText('Assalamu alaikum, সারোয়ার')).toBeVisible()
  // The Bengali letters get the Bengali font, not boxes: a real glyph advance means they were shaped.
  const width = await card(page).locator('strong').evaluate(element => element.getBoundingClientRect().width)
  expect(width).toBeGreaterThan(40)
})

test('long names and emails are cut with an ellipsis and never widen the sidebar', async ({ page }) => {
  const displayName = 'Muhammad Abdur-Rahman Al-Hussaini Ibn Abdul Qadir Al-Baghdadi'
  const email = 'very.long.email.address.for.testing.truncation@subdomain.example-company.com'
  await signInAs(page, { displayName, email })
  await page.goto('/')
  const strong = card(page).locator('strong')
  const small = card(page).locator('.account-card-text small')
  for (const element of [strong, small]) {
    const cut = await element.evaluate(node => ({ over: node.scrollWidth > node.clientWidth, overflow: getComputedStyle(node).textOverflow }))
    expect(cut).toEqual({ over: true, overflow: 'ellipsis' })
  }
  await expect(page.getByRole('link', { name: /^Signed in as Muhammad/ })).toHaveAttribute('title', `${displayName} · ${email}`)
  const boxes = await page.evaluate(() => {
    const sidebar = document.querySelector('.sidebar')!.getBoundingClientRect()
    const trigger = document.querySelector('.account-card-menu')!.getBoundingClientRect()
    return { sidebarRight: sidebar.right, triggerRight: trigger.right, scroll: document.documentElement.scrollWidth, width: innerWidth }
  })
  expect(boxes.triggerRight).toBeLessThanOrEqual(boxes.sidebarRight)
  expect(boxes.scroll).toBeLessThanOrEqual(boxes.width)
  // The account page wraps them instead.
  await page.goto('/#/account')
  const profile = page.getByRole('region', { name: 'Profile' })
  await expect(profile.getByText(email)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test.describe('profile picture', () => {
  const google = 'https://lh3.googleusercontent.com/a/photo=s96-c'

  test('a Google picture is shown; if it cannot load, the initials stay', async ({ page }) => {
    await page.route('https://lh3.googleusercontent.com/**', route => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }))
    await signInAs(page, { avatarUrl: google })
    await page.goto('/')
    const image = card(page).locator('.user-avatar img')
    await expect(image).toHaveAttribute('src', google)
    await expect(image).toHaveAttribute('referrerpolicy', 'no-referrer')
    await expect(image).toHaveAttribute('alt', '')
    await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(1)
  })

  test('a blocked picture falls back to the initials', async ({ page }) => {
    await page.route('https://lh3.googleusercontent.com/**', route => route.abort())
    await signInAs(page, { avatarUrl: google, displayName: 'Md Sarowar Hossain' })
    await page.goto('/')
    await expect(card(page).locator('.user-avatar')).toHaveText('MH')
    await expect(card(page).locator('.user-avatar img')).toHaveCount(0)
  })

  test('pictures from other hosts are never requested', async ({ page }) => {
    const requested: string[] = []
    await page.route('https://evil.example.com/**', route => { requested.push(route.request().url()); return route.abort() })
    await signInAs(page, { avatarUrl: 'https://evil.example.com/track.png' })
    await page.goto('/#/account')
    await expect(page.getByRole('region', { name: 'Profile' }).locator('.user-avatar')).toHaveText('T')
    expect(requested).toEqual([])
  })
})

test('the next account on this PC never inherits the previous account’s messages', async ({ page }) => {
  const other = { ...USER, id: '0198f0c2-0000-7000-8000-0000000other', email: 'other@example.com', displayName: 'Other' }
  const pushed: string[] = []
  const privateMessage = { id: 'c-0198f0c2-0000-7000-8000-00000000mine', kind: 'custom', text: 'MY PRIVATE MESSAGE', label: '', enabled: true, favorite: false, screen: '' }
  await signInAs(page, {}, { taskbarReminder: { ...defaultSettings.taskbarReminder, tipDismissed: true, items: [privateMessage] } })
  await page.route(`${API}/v1/**`, async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() === 'POST') pushed.push(`${path} ${request.postData() ?? ''}`)
    if (path === '/v1/auth/logout') { await json(route, 204, null); return }
    if (path === '/v1/auth/login') { await json(route, 200, { user: other, accessToken: 'access', accessTokenExpiresIn: 900, refreshToken: 'refresh-other', deviceId: null }); return }
    await route.fallback()
  })
  await page.goto('/')
  // The first account's list is synced on this PC.
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('noor.sync.v1:')))).toHaveLength(1)
  await page.getByRole('button', { name: 'Account menu' }).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Sign in to Noor' })).toBeVisible()
  // Nothing of the first account is left in the sync cache, and no old user data in the stored account.
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('noor.sync.v1:')))).toEqual([])
  expect(await page.evaluate(() => localStorage.getItem('noor.account.preview'))).toBeNull()

  pushed.length = 0
  await page.getByLabel('Email').fill('other@example.com')
  await page.getByLabel('Password').fill('another password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('link', { name: /^Signed in as Other, other@example.com/ })).toBeVisible()
  await expect(page.getByText('Assalamu alaikum, Other')).toBeVisible()
  await expect(page.getByText('Assalamu alaikum, Tester')).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('noor.sync.v1:')))).toEqual([`noor.sync.v1:${other.id}`])
  expect(pushed.join('\n')).not.toContain('MY PRIVATE MESSAGE')
  expect(await page.evaluate(() => localStorage.getItem('noor.settings.v1'))).not.toContain('MY PRIVATE MESSAGE')
  expect(await page.evaluate(() => localStorage.getItem('noor.sync.owner'))).toBe(other.id)
})

test('the same account signing in again keeps its messages', async ({ page }) => {
  const mine = { id: 'c-0198f0c2-0000-7000-8000-00000000mine', kind: 'custom', text: 'KEEP ME', label: '', enabled: true, favorite: false, screen: '' }
  await signInAs(page, {}, { taskbarReminder: { ...defaultSettings.taskbarReminder, tipDismissed: true, items: [mine] } })
  await page.route(`${API}/v1/auth/login`, route => json(route, 200, { user: USER, accessToken: 'access', accessTokenExpiresIn: 900, refreshToken: 'refresh-again', deviceId: null }))
  await page.goto('/')
  await expect.poll(() => page.evaluate(() => localStorage.getItem('noor.sync.owner'))).toBe(USER.id)
  await page.getByRole('button', { name: 'Account menu' }).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await page.getByLabel('Email').fill('tester@example.com')
  await page.getByLabel('Password').fill('the same password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('link', { name: /^Signed in as Tester/ })).toBeVisible()
  await expect.poll(() => page.evaluate(() => localStorage.getItem('noor.settings.v1'))).toContain('KEEP ME')
})

test('offline and sync problems are named in the sidebar', async ({ page }) => {
  await signInAs(page, {})
  await page.route(`${API}/v1/sync`, route => route.abort('connectionrefused'))
  await page.goto('/')
  await expect(card(page).locator('.sync-line')).toHaveText('Offline')
  await expect(card(page).locator('.sync-dot')).toHaveClass(/sync-offline/)
})
