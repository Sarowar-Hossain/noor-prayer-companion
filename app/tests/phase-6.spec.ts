import { expect, test, type Page } from '@playwright/test'
import { idleAudioStatus } from '../src/types/audio'
import { defaultSettings } from '../src/types/settings'

function watchRuntime(page: Page) {
  const failures: string[] = []
  page.on('pageerror', error => failures.push(`Page error: ${error.message}`))
  page.on('console', message => { if (message.type() === 'error') failures.push(`Console error: ${message.text()}`) })
  return failures
}

const twoMessages = [
  { id: 'c-a', kind: 'custom', text: 'First message', label: '', enabled: true, favorite: false, screen: '' },
  { id: 'c-b', kind: 'custom', text: 'Second message', label: '', enabled: true, favorite: false, screen: '' },
]

async function openReminder(page: Page, patch: Record<string, unknown> = {}) {
  await page.addInitScript(settings => {
    localStorage.setItem('noor.settings.v1', JSON.stringify(settings))
  }, { ...defaultSettings, onboardingSeen: true, taskbarReminder: { ...defaultSettings.taskbarReminder, tipDismissed: true, ...patch } })
  await page.goto('/#/reminder')
  await expect(page.getByRole('heading', { name: 'Taskbar Reminder', exact: true })).toBeVisible()
}

test('reminder page has five keyboard-reachable tabs and the language is switchable', async ({ page }) => {
  const failures = watchRuntime(page)
  await openReminder(page)
  const tabs = page.getByRole('tab')
  await expect(tabs).toHaveCount(5)
  await tabs.first().focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('tab', { selected: true })).toHaveText(/Messages/i)
  await page.keyboard.press('End')
  await expect(page.getByRole('tab', { selected: true })).toHaveText(/Help/i)
  await page.getByRole('button', { name: 'বাংলা' }).click()
  await expect(page.getByRole('tab').first()).not.toHaveText(/Status/)
  expect(failures).toEqual([])
})

test('a custom message of any language is added, kept exactly as typed, and can be starred and removed', async ({ page }) => {
  const failures = watchRuntime(page)
  await openReminder(page)
  await page.getByRole('tab', { name: /Messages/i }).click()
  const text = 'ধৈর্য ধরো — Keep going, الصبر'
  await page.getByLabel('Add your own message').fill(text)
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  const row = page.locator('.reminder-item', { hasText: text })
  await expect(row).toHaveCount(1)
  await expect(row).toContainText(/No small line|larger/i)
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('noor.settings.v1')!).taskbarReminder.items.at(-1))
  expect(saved).toMatchObject({ kind: 'custom', text, enabled: true, favorite: false, screen: '' })
  await row.getByRole('button', { name: /favourite|star/i }).first().click()
  const starred = await page.evaluate(() => JSON.parse(localStorage.getItem('noor.settings.v1')!).taskbarReminder.items.at(-1).favorite)
  expect(starred).toBe(true)
  await row.getByRole('button', { name: /^Remove message/i }).click()
  await expect(page.locator('.reminder-item', { hasText: text })).toHaveCount(0)
  expect(failures).toEqual([])
})

test('messages can be reordered with the keyboard buttons and the order persists', async ({ page }) => {
  const failures = watchRuntime(page)
  await openReminder(page, { items: twoMessages })
  await page.getByRole('tab', { name: /Messages/i }).click()
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('noor.settings.v1')!).taskbarReminder.items.map((item: { id: string }) => item.id))
  await page.getByRole('button', { name: /Move message 1 down/i }).click()
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('noor.settings.v1')!).taskbarReminder.items.map((item: { id: string }) => item.id))
  expect(after[0]).toBe(before[1])
  expect(after[1]).toBe(before[0])
  expect(failures).toEqual([])
})

test('rotation tab offers the new intervals, shuffle, favourites only and a schedule', async ({ page }) => {
  const failures = watchRuntime(page)
  await openReminder(page)
  await page.getByRole('tab', { name: /Rotation/i }).click()
  const interval = page.locator('select').first()
  const values = await interval.locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value))
  expect(values).toEqual(['0', '15', '30', '60', '120', '240', '1440'])
  await interval.selectOption('1440')
  await page.getByRole('switch', { name: /only at certain times/i }).click()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('noor.settings.v1')!).taskbarReminder)
  expect(saved.intervalMinutes).toBe(1440)
  expect(saved.schedule.enabled).toBe(true)
  await expect(page.getByRole('switch', { name: /shuffle/i })).toBeVisible()
  await expect(page.getByRole('switch', { name: /starred messages only/i })).toBeVisible()
  expect(failures).toEqual([])
})

test('the first-run tip appears in the native app until it is dismissed', async ({ page }) => {
  const failures = watchRuntime(page)
  await page.addInitScript(({ settings, audio }) => {
    let current = settings
    const status = { visible: true, hiddenReason: null, shownOn: ['m1'], snoozedUntil: 0 }
    Object.assign(window, {
      __TAURI__: {
        core: { invoke: (command: string, args?: { json?: unknown }) => {
          if (command === 'get_settings') return Promise.resolve({ settings: current, recoveredFromCorruption: false, sourceExists: true })
          if (command === 'save_settings') { current = args?.json; return Promise.resolve() }
          if (command === 'get_audio_status') return Promise.resolve(audio)
          if (command === 'get_reminder_status') return Promise.resolve(status)
          if (command === 'get_taskbar_catalog') return Promise.resolve({ catalogVersion: 1, arabicSource: { name: 'Tanzil', url: 'https://tanzil.net', notice: '' }, verses: [] })
          if (command === 'get_reminder_monitors') return Promise.resolve([])
          return Promise.resolve(null)
        } },
        event: { listen: () => Promise.resolve(() => {}) },
        window: { getCurrentWindow: () => ({ label: 'main' }) },
      },
    })
  }, { settings: { ...defaultSettings, onboardingSeen: true }, audio: idleAudioStatus })
  await page.goto('/')
  const tip = page.getByRole('status').filter({ hasText: /right-click/i })
  await expect(tip).toBeVisible()
  await page.getByRole('button', { name: 'Got it' }).click()
  await expect(tip).toHaveCount(0)
  expect(failures).toEqual([])
})

test('reminder page fits a 375 px phone width without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await openReminder(page)
  for (const name of [/Messages/i, /Rotation/i, /Screens/i, /Help/i]) {
    await page.getByRole('tab', { name }).click()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(1)
  }
})
