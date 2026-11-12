import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { defaultSettings, type AppSettings, type LocationProfile } from '../src/types/settings'

const wuhan: LocationProfile = {
  id: 'wuhan-cn',
  label: 'Wuhan, Hubei, China',
  city: 'Wuhan',
  region: 'Hubei',
  country: 'China',
  latitude: 30.5928,
  longitude: 114.3055,
  timeZone: 'Asia/Shanghai',
  source: 'manual_city',
  updatedAt: '2026-11-11T00:00:00.000Z',
}

const configured: AppSettings = { ...defaultSettings, onboardingSeen: true, closeToTray: false, location: wuhan }

function watchRuntime(page: Page) {
  const failures: string[] = []
  page.on('pageerror', error => failures.push(`Page error: ${error.message}`))
  page.on('console', message => {
    if (message.type() === 'error') failures.push(`Console error: ${message.text()}`)
  })
  page.on('response', response => {
    if (response.status() >= 400) failures.push(`HTTP ${response.status()}: ${response.url()}`)
  })
  return failures
}

async function seed(page: Page, settings: AppSettings = configured) {
  await page.addInitScript(value => {
    if (!localStorage.getItem('noor.settings.v1')) localStorage.setItem('noor.settings.v1', JSON.stringify(value))
  }, settings)
}

async function savedSettings(page: Page): Promise<AppSettings> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('noor.settings.v1')!))
}

async function capture(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(`${name}.png`)
  await page.screenshot({ path, fullPage: true, animations: 'disabled' })
  await testInfo.attach(name, { path, contentType: 'image/png' })
}

async function openRoute(page: Page, label: 'Overview' | 'Location & Calculation' | 'Appearance & Widget') {
  if (await page.getByRole('button', { name: 'Open navigation' }).isVisible()) {
    await page.getByRole('button', { name: 'Open navigation' }).click()
  }
  await page.getByRole('link', { name: label, exact: true }).click()
}

test('invalid drafts preserve saved settings; Hanafi and Fajr offset persist', async ({ page }, testInfo) => {
  const failures = watchRuntime(page)
  await seed(page)
  await page.goto('/#/location')
  await expect(page.getByRole('heading', { name: 'Location & Calculation', exact: true })).toBeVisible()
  const latitude = page.getByLabel('Latitude', { exact: true })
  await latitude.fill('91')
  await expect(page.getByRole('alert').filter({ hasText: 'Latitude must be a number from -90 to 90.' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Apply location & calculation' })).toBeDisabled()
  expect((await savedSettings(page)).location).toEqual(wuhan)

  await latitude.fill(String(wuhan.latitude))
  await page.getByLabel('Madhab / Asr rule').selectOption('hanafi')
  await page.getByLabel('Fajr offset in minutes').fill('5')
  await expect(page.getByRole('table').locator('tr').filter({ hasText: 'Fajr' })).toContainText('+5 min')
  await page.getByRole('button', { name: 'Apply location & calculation' }).click()
  await expect.poll(async () => (await savedSettings(page)).prayer.offsets.Fajr).toBe(5)
  await capture(page, testInfo, 'desktop-location-editor')

  await page.reload()
  await openRoute(page, 'Overview')
  await page.locator('.prayer-row-button').filter({ hasText: 'Fajr' }).click()
  await expect(page.locator('#prayer-detail-Fajr')).toContainText('+5 min')
  await expect(page.locator('.status-panel')).toContainText('Hanafi Asr')
  expect((await savedSettings(page)).prayer.madhab).toBe('hanafi')
  expect(failures).toEqual([])
})

test('reset adjustments supports cancellation and confirmed persistence', async ({ page }) => {
  const failures = watchRuntime(page)
  await seed(page, { ...configured, prayer: { ...configured.prayer, offsets: { ...configured.prayer.offsets, Fajr: 5, Isha: -3 } } })
  await page.goto('/#/location')
  await page.getByRole('button', { name: 'Reset all adjustments' }).click()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByLabel('Fajr offset in minutes')).toHaveValue('5')
  await page.getByRole('button', { name: 'Reset all adjustments' }).click()
  await page.getByRole('button', { name: 'Reset offsets', exact: true }).click()
  for (const prayer of ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha']) {
    await expect(page.getByLabel(`${prayer} offset in minutes`)).toHaveValue('0')
  }
  expect((await savedSettings(page)).prayer.offsets.Fajr).toBe(5)
  await page.getByRole('button', { name: 'Apply location & calculation' }).click()
  await expect.poll(async () => (await savedSettings(page)).prayer.offsets.Fajr).toBe(0)
  expect(Object.values((await savedSettings(page)).prayer.offsets)).toEqual([0, 0, 0, 0, 0])
  expect(failures).toEqual([])
})

test('offline city search updates the schedule without external requests', async ({ page }) => {
  const failures = watchRuntime(page)
  await seed(page)
  await page.goto('/')
  await expect(page.locator('.prayer-row')).toHaveCount(5)
  const wuhanTimes = await page.locator('.prayer-row time').allTextContents()
  await openRoute(page, 'Location & Calculation')
  const externalRequests: string[] = []
  page.on('request', request => {
    const url = request.url()
    if (/^https?:/.test(url) && new URL(url).origin !== 'http://127.0.0.1:4173') externalRequests.push(url)
  })
  await page.getByLabel('Search the offline city catalog').fill('London')
  await page.getByRole('button', { name: /London, England/ }).click()
  await expect(page.getByLabel('IANA time zone')).toHaveValue('Europe/London')
  await page.getByRole('button', { name: 'Apply location & calculation' }).click()
  await expect.poll(async () => (await savedSettings(page)).location?.id).toBe('london-gb')
  await openRoute(page, 'Overview')
  await expect(page.locator('.status-panel')).toContainText('London, England, United Kingdom')
  await expect(page.locator('.prayer-panel')).toContainText('Europe/London')
  expect(await page.locator('.prayer-row time').allTextContents()).not.toEqual(wuhanTimes)
  expect(externalRequests).toEqual([])
  expect(failures).toEqual([])
})

test('computer clock preference preserves prayer-location schedule times', async ({ page }) => {
  const failures = watchRuntime(page)
  await seed(page)
  await page.goto('/')
  await expect(page.locator('.live-clock')).toContainText('Prayer location time')
  await openRoute(page, 'Appearance & Widget')
  await page.getByRole('switch', { name: 'Use computer clock' }).click()
  await expect.poll(async () => (await savedSettings(page)).widget.clockZone).toBe('pc_local')
  await openRoute(page, 'Overview')
  await expect(page.locator('.live-clock')).toContainText('Computer local time')
  const computerZone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
  await expect(page.locator('.live-clock')).toContainText(computerZone)
  await expect(page.locator('.prayer-panel')).toContainText('Asia/Shanghai')
  expect(failures).toEqual([])
})

test('configured Overview and Location fit every responsive breakpoint', async ({ page }, testInfo) => {
  const failures = watchRuntime(page)
  await seed(page)
  await page.goto('/')
  for (const width of [375, 760, 761, 1000, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await openRoute(page, 'Overview')
    await expect(page.locator('.prayer-row')).toHaveCount(5)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await capture(page, testInfo, `overview-${width}`)
    await openRoute(page, 'Location & Calculation')
    await expect(page.getByRole('table')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(await page.locator('.schedule-table-wrap').evaluate(element => element.scrollWidth >= element.clientWidth)).toBe(true)
    await capture(page, testInfo, `location-${width}`)
  }
  expect(failures).toEqual([])
})
