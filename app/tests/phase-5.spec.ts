import { expect, test, type Page } from '@playwright/test'
import { idleAudioStatus, type AudioStatus } from '../src/types/audio'
import { defaultSettings, type AppSettings, type LocationProfile } from '../src/types/settings'

const wuhan: LocationProfile = {
  id: 'wuhan-cn', label: 'Wuhan, Hubei, China', city: 'Wuhan', region: 'Hubei', country: 'China',
  latitude: 30.5928, longitude: 114.3055, timeZone: 'Asia/Shanghai', source: 'manual_city',
  updatedAt: '2026-11-11T00:00:00.000Z',
}
const configured: AppSettings = { ...defaultSettings, onboardingSeen: true, location: wuhan }

function watchRuntime(page: Page) {
  const failures: string[] = []
  page.on('pageerror', error => failures.push(`Page error: ${error.message}`))
  page.on('console', message => { if (message.type() === 'error') failures.push(`Console error: ${message.text()}`) })
  page.on('response', response => { if (response.status() >= 400) failures.push(`HTTP ${response.status()}: ${response.url()}`) })
  return failures
}

async function seed(page: Page, settings: AppSettings = configured) {
  await page.addInitScript(value => {
    localStorage.setItem('noor.settings.v1', JSON.stringify(value))
  }, settings)
}

test('guided setup tests audio and previews unsaved draft prayer times in the widget', async ({ page }, testInfo) => {
  const failures = watchRuntime(page)
  await page.clock.install({ time: new Date('2026-11-10T04:00:00Z') })
  await page.goto('/')
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Get started' }).click()
  await dialog.getByLabel('Search the offline city catalog').fill('Wuhan')
  await dialog.getByRole('button', { name: /Wuhan, Hubei/ }).click()
  await dialog.getByRole('button', { name: 'Continue' }).click()
  await expect(dialog.getByRole('table')).toContainText('Fajr')
  await dialog.getByRole('button', { name: 'Continue' }).click()

  await dialog.getByRole('button', { name: 'Play Test' }).click()
  await expect(dialog.getByRole('button', { name: 'Stop Preview' })).toBeEnabled()
  await dialog.getByLabel('Setup test volume').focus()
  await dialog.getByLabel('Setup test volume').press('End')
  await dialog.getByRole('button', { name: 'Stop Preview' }).click()
  await expect(dialog.getByRole('button', { name: 'Stop Preview' })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Continue' }).click()

  await expect(dialog.locator('.setup-widget-preview .widget-prayer-row')).toHaveCount(5)
  await expect(dialog.locator('.setup-widget-preview')).toContainText('Wuhan')
  await expect(dialog.locator('.setup-widget-preview')).toContainText('12:08 PM')
  const beforeFinish = await page.evaluate(() => JSON.parse(localStorage.getItem('noor.settings.v1')!) as AppSettings)
  expect(beforeFinish.location).toBeNull()
  expect(beforeFinish.audio.appVolume).toBe(1)
  await testInfo.attach('phase-5-widget-draft', { body: await page.screenshot(), contentType: 'image/png' })
  await dialog.getByRole('button', { name: 'Finish setup' }).click()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('noor.settings.v1')!) as AppSettings)
  expect(saved.location?.id).toBe('wuhan-cn')
  expect(failures).toEqual([])
})

test('reduced motion disables nonessential animation and diagnostics remain responsive', async ({ page }) => {
  const failures = watchRuntime(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await seed(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/#/settings')
  await expect(page.getByRole('heading', { name: 'Schedule and playback' })).toBeVisible()
  const durations = await page.locator('.settings-panel').first().evaluate(element => {
    const style = getComputedStyle(element)
    const seconds = (value: string) => value.endsWith('ms') ? Number.parseFloat(value) / 1000 : Number.parseFloat(value)
    return { animation: seconds(style.animationDuration), transition: seconds(style.transitionDuration), scroll: style.scrollBehavior }
  })
  expect(durations.animation).toBeLessThanOrEqual(0.001)
  expect(durations.transition).toBeLessThanOrEqual(0.001)
  expect(durations.scroll).toBe('auto')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await expect(page.getByRole('button', { name: 'Clear older history' })).toBeDisabled()
  expect(failures).toEqual([])
})

test('native diagnostics are privacy-safe and clear older history with confirmation', async ({ page }) => {
  const failures = watchRuntime(page)
  const nativeSettings: AppSettings = {
    ...configured,
    audio: { ...configured.audio, masterEnabled: true, perPrayerEnabled: { ...configured.audio.perPrayerEnabled, Fajr: true } },
  }
  const initialStatus: AudioStatus = {
    ...idleAudioStatus,
    scheduleReady: true,
    scheduleRevision: 'wuhan-cn|revision',
    nextTrigger: { occurrenceKey: 'wuhan-cn|2026-11-12|Fajr', prayer: 'Fajr', effectiveInstant: '2026-11-11T21:23:00Z', serviceLocalDate: '2026-11-12' },
    lastEvent: {
      occurrenceKey: 'wuhan-cn|2026-11-11|Dhuhr', locationProfileId: 'wuhan-cn', serviceLocalDate: '2026-11-11', prayer: 'Dhuhr',
      scheduledInstant: '2026-11-11T04:08:00Z', revision: 'wuhan-cn|revision', status: 'stopped', updatedAt: 1794379968373,
      lastAttemptAt: 1794379960000, playbackStartedAt: 1794379960000, reason: 'Stopped by the user',
    },
  }
  await page.addInitScript(({ initialStatus, nativeSettings }) => {
    const invocations: { command: string }[] = []
    Object.assign(window, {
      __phase5Invocations: invocations,
      __TAURI__: {
        core: { invoke: (command: string) => {
          invocations.push({ command })
          if (command === 'get_settings') return Promise.resolve({ settings: nativeSettings, recoveredFromCorruption: false, sourceExists: true })
          if (command === 'get_audio_status') return Promise.resolve(initialStatus)
          if (command === 'clear_diagnostic_history') return Promise.resolve(2)
          return Promise.resolve()
        } },
        event: { listen: () => Promise.resolve(() => {}) },
      },
    })
  }, { initialStatus, nativeSettings })
  await page.clock.install({ time: new Date('2026-11-10T04:00:00Z') })
  await page.goto('/#/settings')
  const panel = page.locator('.diagnostics-panel')
  await expect(panel).toContainText('Wuhan, Hubei, China')
  await expect(panel).toContainText('Asia/Shanghai')
  await expect(panel).toContainText('Fajr')
  await expect(panel).toContainText('Dhuhr · stopped')
  await expect(panel).toContainText('adhan@4.4.6')
  await expect(panel).toContainText('Rodio 0.21.1')
  await expect(panel).not.toContainText('30.5928')
  await expect(panel).not.toContainText('114.3055')

  await panel.getByRole('button', { name: 'Clear older history' }).click()
  await panel.getByRole('button', { name: 'Confirm clear' }).click()
  await expect(panel.getByRole('status')).toContainText('2 older records cleared')
  expect(await page.evaluate(() => (window as Window & { __phase5Invocations: { command: string }[] }).__phase5Invocations.some(call => call.command === 'clear_diagnostic_history'))).toBe(true)
  expect(failures).toEqual([])
})
