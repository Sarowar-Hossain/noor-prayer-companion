import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { idleAudioStatus, type AudioStatus } from '../src/types/audio'
import { defaultSettings, type AppSettings, type LocationProfile } from '../src/types/settings'

const wuhan: LocationProfile = {
  id: 'wuhan-cn', label: 'Wuhan, Hubei, China', city: 'Wuhan', region: 'Hubei', country: 'China',
  latitude: 30.5928, longitude: 114.3055, timeZone: 'Asia/Shanghai', source: 'manual_city',
  updatedAt: '2026-11-11T00:00:00.000Z',
}
const configured: AppSettings = { ...defaultSettings, onboardingSeen: true, closeToTray: false, location: wuhan }

function watchRuntime(page: Page) {
  const failures: string[] = []
  page.on('pageerror', error => failures.push(`Page error: ${error.message}`))
  page.on('console', message => { if (message.type() === 'error') failures.push(`Console error: ${message.text()}`) })
  page.on('response', response => { if (response.status() >= 400) failures.push(`HTTP ${response.status()}: ${response.url()}`) })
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

test('master, five prayer switches, bundled voice, and volume persist independently', async ({ page }, testInfo) => {
  const failures = watchRuntime(page)
  await seed(page)
  await page.clock.install({ time: new Date('2026-11-10T04:00:00Z') })
  await page.goto('/#/audio')
  await expect(page.getByRole('switch', { name: 'Automatic adhan', exact: true })).not.toBeChecked()
  await expect(page.getByRole('switch', { name: /^(Fajr|Dhuhr|Asr|Maghrib|Isha) adhan$/ })).toHaveCount(5)
  await page.getByRole('switch', { name: 'Automatic adhan', exact: true }).click()
  await page.getByRole('switch', { name: 'Fajr adhan' }).click()
  await page.getByRole('switch', { name: 'Maghrib adhan' }).click()
  await expect.poll(async () => (await savedSettings(page)).audio.perPrayerEnabled.Fajr).toBe(true)
  await expect.poll(async () => (await savedSettings(page)).audio.perPrayerEnabled.Dhuhr).toBe(false)
  await expect(page.locator('.panel-heading').filter({ hasText: 'Prayer controls' })).toContainText('2 of 5 enabled')
  await page.getByLabel('Adhan volume').focus()
  await page.getByLabel('Adhan volume').press('End')
  await page.getByLabel('Adhan volume').press('ArrowLeft')
  await page.getByLabel('Adhan volume').press('ArrowLeft')
  await expect.poll(async () => (await savedSettings(page)).audio.appVolume).toBe(0.98)
  await expect(page.getByLabel('Recitation')).toHaveValue('beautiful-adhan-adam-synagda')
  await expect(page.locator('.audio-license')).toContainText('CC0 1.0')
  await capture(page, testInfo, 'audio-configured')
  expect(failures).toEqual([])
})

test('prayer preview stops cleanly and never creates a prayer event', async ({ page }) => {
  const failures = watchRuntime(page)
  await seed(page)
  await page.goto('/#/audio')
  await page.getByRole('button', { name: 'Preview Fajr' }).click()
  await expect(page.locator('.audio-status-banner')).toContainText('Testing Fajr')
  await expect(page.locator('.audio-status-banner')).toContainText('Preview only')
  await expect(page.locator('.audio-diagnostics')).toContainText('No prayer events yet')
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeDisabled()
  await expect(page.locator('.audio-diagnostics')).toContainText('No prayer events yet')
  expect((await savedSettings(page)).prayer).toEqual(configured.prayer)
  expect(failures).toEqual([])
})

test('master mute immediately silences an active preview', async ({ page }) => {
  const failures = watchRuntime(page)
  await seed(page)
  await page.goto('/#/audio')
  await page.getByRole('switch', { name: 'Automatic adhan', exact: true }).click()
  await page.getByRole('button', { name: 'Play Test' }).click()
  await expect(page.locator('.audio-status-banner')).toContainText('Testing the bundled adhan')
  await page.getByRole('switch', { name: 'Automatic adhan', exact: true }).click()
  await expect(page.locator('.audio-status-banner')).toContainText('Automatic adhan is muted')
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeDisabled()
  await expect.poll(async () => (await savedSettings(page)).audio.masterEnabled).toBe(false)
  expect(failures).toEqual([])
})

test('widget shows Now and Stop during playback, then restores next prayer', async ({ page }, testInfo) => {
  const failures = watchRuntime(page)
  await seed(page)
  await page.clock.install({ time: new Date('2026-11-10T04:00:00Z') })
  await page.goto('/#/audio')
  await page.getByRole('button', { name: 'Preview Maghrib' }).click()
  await page.setViewportSize({ width: 360, height: 560 })
  await page.evaluate(() => { window.location.hash = '/widget' })
  await expect(page.locator('.widget-playback h2')).toHaveText('Now: Maghrib')
  await expect(page.locator('.widget-prayer-row')).toHaveCount(5)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight)).toBe(true)
  await capture(page, testInfo, 'widget-playing')
  await page.locator('.widget-playback').getByRole('button', { name: 'Stop' }).click()
  await expect(page.locator('.widget-playback')).toHaveCount(0)
  await expect(page.locator('.widget-next')).toHaveAttribute('aria-label', 'Next prayer')
  expect(failures).toEqual([])
})

test('native bridge publishes the real snapshot and renders scheduled status without a React timer', async ({ page }) => {
  const failures = watchRuntime(page)
  await seed(page)
  await page.addInitScript(({ initialStatus, settings }) => {
    const invocations: { command: string; args?: Record<string, unknown> }[] = []
    Object.assign(window, {
      __phase4Invocations: invocations,
      __TAURI__: {
        core: { invoke: (command: string, args?: Record<string, unknown>) => {
          invocations.push({ command, args })
          if (command === 'get_audio_status') return Promise.resolve(initialStatus)
          if (command === 'get_settings') return Promise.resolve({ settings, recoveredFromCorruption: false, sourceExists: true })
          return Promise.resolve()
        } },
        event: { listen: (name: string, handler: (event: { payload: AudioStatus }) => void) => {
          if (name === 'noor:audio-changed') Object.assign(window, { __phase4AudioListener: handler })
          return Promise.resolve(() => {})
        } },
        window: { getCurrentWindow: () => ({ label: 'widget' }) },
      },
    })
  }, { initialStatus: idleAudioStatus, settings: configured })
  await page.clock.install({ time: new Date('2026-11-10T04:00:00Z') })
  await page.goto('/#/widget')
  await expect.poll(() => page.evaluate(() => {
    const calls = (window as Window & { __phase4Invocations: { command: string }[] }).__phase4Invocations
    return calls.some(call => call.command === 'replace_prayer_schedule')
  })).toBe(true)
  const snapshot = await page.evaluate(() => {
    const calls = (window as Window & { __phase4Invocations: { command: string; args?: { snapshot?: { days: unknown[]; revision: string } } }[] }).__phase4Invocations
    return calls.find(call => call.command === 'replace_prayer_schedule')?.args?.snapshot
  })
  expect(snapshot?.days).toHaveLength(3)
  expect(snapshot?.revision).toContain('adhan@4.4.6')

  const playing: AudioStatus = { ...idleAudioStatus, playbackState: 'playing', source: 'scheduled', prayer: 'Maghrib', scheduleReady: true }
  await page.evaluate(payload => {
    const listener = (window as Window & { __phase4AudioListener?: (event: { payload: AudioStatus }) => void }).__phase4AudioListener
    listener?.({ payload })
  }, playing)
  await expect(page.locator('.widget-playback h2')).toHaveText('Now: Maghrib')
  await page.locator('.widget-playback').getByRole('button', { name: 'Stop' }).click()
  await expect.poll(() => page.evaluate(() => {
    const calls = (window as Window & { __phase4Invocations: { command: string }[] }).__phase4Invocations
    return calls.some(call => call.command === 'stop_audio')
  })).toBe(true)
  expect(failures).toEqual([])
})

test('audio failure and sign-in preference are visible and controlled', async ({ page }) => {
  const failures = watchRuntime(page)
  await seed(page)
  await page.addInitScript(() => { HTMLMediaElement.prototype.play = () => Promise.reject(new Error('Test output unavailable')) })
  await page.goto('/#/audio')
  await page.getByRole('button', { name: 'Play Test' }).click()
  await expect(page.getByRole('alert')).toContainText('Test output unavailable')
  await page.getByRole('link', { name: 'General Settings', exact: true }).click()
  await page.getByRole('switch', { name: 'Launch Noor at Windows sign-in' }).click()
  await expect.poll(async () => (await savedSettings(page)).launchAtSignIn).toBe(true)
  expect(failures).toEqual([])
})
