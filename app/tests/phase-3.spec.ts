import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { defaultSettings, prayerNames, type AppSettings, type LocationProfile } from '../src/types/settings'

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

async function openWidgetActions(page: Page) {
  const menu = page.locator('.widget-menu')
  if (!await menu.evaluate(element => (element as HTMLDetailsElement).open)) await page.getByLabel('Widget actions').click()
  await expect(menu).toHaveAttribute('open', '')
}

test('widget and Overview share all five real times, zone, and next prayer', async ({ page }, testInfo) => {
  const failures = watchRuntime(page)
  await seed(page)
  await page.clock.install({ time: new Date('2026-11-10T04:00:00Z') })
  await page.goto('/')
  await expect(page.locator('.prayer-row time')).toHaveCount(5)
  const overviewTimes = await page.locator('.prayer-row time').evaluateAll(elements => elements.map(element => element.getAttribute('datetime')))
  const nextPrayer = await page.locator('.next-prayer h2').textContent()
  expect(overviewTimes).toHaveLength(5)
  expect(overviewTimes.every(Boolean)).toBe(true)

  await page.goto('/#/widget')
  await expect(page.locator('.widget-prayer-row')).toHaveCount(5)
  const widgetTimes = await page.locator('.widget-prayer-row time').evaluateAll(elements => elements.map(element => element.getAttribute('datetime')))
  expect(widgetTimes).toEqual(overviewTimes)
  await expect(page.locator('.widget-next h2')).toHaveText(nextPrayer!)
  await expect(page.locator('.widget-clock small')).toContainText('Prayer location time · Asia/Shanghai')
  await expect(page.locator('.widget-prayer-row').allTextContents()).resolves.toEqual(expect.arrayContaining(prayerNames.map(name => expect.stringContaining(name))))
  await capture(page, testInfo, 'widget-overview-parity')
  expect(failures).toEqual([])
})

test('after Isha the widget identifies tomorrow Fajr without changing today five times', async ({ page }) => {
  const failures = watchRuntime(page)
  await seed(page)
  await page.clock.install({ time: new Date('2026-11-10T14:00:00Z') })
  await page.goto('/#/widget')
  await expect(page.locator('.widget-next')).toContainText('UP NEXT · TOMORROW')
  await expect(page.locator('.widget-next h2')).toHaveText('Fajr')
  await expect(page.locator('.widget-next small')).toContainText('Tomorrow at')
  await expect(page.locator('.widget-prayer-row')).toHaveCount(5)
  await expect(page.locator('.widget-prayer-row.is-next')).toHaveCount(0)
  expect(failures).toEqual([])
})

test('unconfigured widget uses the computer clock and never fabricates prayer rows', async ({ page }, testInfo) => {
  const failures = watchRuntime(page)
  await seed(page, { ...defaultSettings, onboardingSeen: true, closeToTray: false })
  await page.clock.install({ time: new Date('2026-11-10T04:00:00Z') })
  await page.goto('/#/widget')
  await expect(page.getByRole('heading', { name: 'Set your prayer location' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Choose location' })).toBeVisible()
  await expect(page.locator('.widget-clock small')).toContainText('Computer local time')
  await expect(page.locator('.widget-clock strong')).not.toHaveText('—:—')
  await expect(page.locator('.widget-prayer-row')).toHaveCount(0)
  await expect(page.locator('.widget-next')).toHaveCount(0)
  await capture(page, testInfo, 'widget-unconfigured')
  expect(failures).toEqual([])
})

test('overflow actions persist mute, always-on-top, and hide preferences', async ({ page }) => {
  const failures = watchRuntime(page)
  await seed(page)
  await page.goto('/#/widget')
  await openWidgetActions(page)
  await page.getByRole('button', { name: 'Unmute adhan' }).click()
  await expect.poll(async () => (await savedSettings(page)).audio.masterEnabled).toBe(true)
  await expect(page.locator('.widget-footer')).toContainText('Adhan Enabled')

  await openWidgetActions(page)
  await page.getByRole('button', { name: 'Always on top', exact: true }).click()
  await expect.poll(async () => (await savedSettings(page)).widget.alwaysOnTop).toBe(true)

  await openWidgetActions(page)
  await page.getByRole('button', { name: 'Hide Widget' }).click()
  await expect.poll(async () => (await savedSettings(page)).widget.shown).toBe(false)
  expect(failures).toEqual([])
})

test('dashboard, location, and settings actions use their deep links', async ({ page }) => {
  const failures = watchRuntime(page)
  await seed(page)
  await page.goto('/#/widget')
  await page.getByRole('button', { name: 'Open Noor dashboard' }).click()
  await expect(page).toHaveURL(/#\/$/)
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()

  await page.goto('/#/widget')
  await page.getByRole('button', { name: 'Change prayer location' }).click()
  await expect(page).toHaveURL(/#\/location$/)
  await expect(page.getByRole('heading', { name: 'Location & Calculation', exact: true })).toBeVisible()

  await page.goto('/#/widget')
  await openWidgetActions(page)
  await page.getByRole('button', { name: 'Widget Settings' }).click()
  await expect(page).toHaveURL(/#\/appearance$/)
  await expect(page.getByRole('heading', { name: 'Appearance & Widget', exact: true })).toBeVisible()
  expect(failures).toEqual([])
})

test('Appearance preview updates live and browser reset explains native positioning', async ({ page }, testInfo) => {
  const failures = watchRuntime(page)
  await seed(page)
  await page.clock.install({ time: new Date('2026-11-10T04:00:00Z') })
  await page.goto('/#/appearance')
  const preview = page.locator('.widget-preview-frame')
  await expect(preview.locator('.widget-prayer-row')).toHaveCount(5)
  await expect(preview.getByRole('timer')).toHaveText(/^\d{2}:\d{2}:\d{2}$/)

  await page.getByRole('switch', { name: 'Show seconds' }).click()
  await expect.poll(async () => (await savedSettings(page)).widget.showSeconds).toBe(false)
  await expect(preview.getByRole('timer')).toHaveText(/^\d{2}:\d{2}$/)
  await page.getByRole('switch', { name: 'Use computer clock' }).click()
  await expect(preview.locator('.widget-clock small')).toContainText('Computer local time')
  await expect.poll(async () => (await savedSettings(page)).widget.clockZone).toBe('pc_local')
  await page.getByRole('switch', { name: 'Use 24-hour clock' }).click()
  await expect.poll(async () => (await savedSettings(page)).clockFormat).toBe('24h')
  await expect(preview.locator('.widget-clock strong')).toHaveText('12:00')

  const opacity = page.getByRole('slider', { name: 'Widget opacity' })
  await opacity.focus()
  await opacity.press('Home')
  for (let step = 0; step < 5; step += 1) await opacity.press('ArrowRight')
  await expect.poll(async () => (await savedSettings(page)).widget.opacity).toBe(0.85)
  await expect(preview.locator('.widget-surface')).toHaveCSS('opacity', '0.85')

  await page.getByRole('button', { name: 'Reset widget position' }).click()
  await expect(page.getByRole('status')).toHaveText('Widget positioning is available in the native Windows app.')
  await capture(page, testInfo, 'appearance-live-preview')
  expect(failures).toEqual([])
})

test('default and compact widget layouts fit at 125% and 150% scaling', async ({ browser }, testInfo) => {
  for (const deviceScaleFactor of [1.25, 1.5]) {
    for (const viewport of [{ width: 360, height: 560 }, { width: 328, height: 500 }]) {
      const context = await browser.newContext({ viewport, deviceScaleFactor })
      const page = await context.newPage()
      const failures = watchRuntime(page)
      await seed(page)
      await page.clock.install({ time: new Date('2026-11-10T04:00:00Z') })
      await page.goto('/#/widget')
      await expect(page.locator('.widget-prayer-row')).toHaveCount(5)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight)).toBe(true)

      const surface = await page.locator('.widget-surface').boundingBox()
      expect(surface).not.toBeNull()
      expect(surface!.x).toBeGreaterThanOrEqual(0)
      expect(surface!.y).toBeGreaterThanOrEqual(0)
      expect(surface!.x + surface!.width).toBeLessThanOrEqual(viewport.width)
      expect(surface!.y + surface!.height).toBeLessThanOrEqual(viewport.height)
      for (const locator of await page.locator('.widget-prayer-row, .widget-footer').all()) {
        const bounds = await locator.boundingBox()
        expect(bounds).not.toBeNull()
        expect(bounds!.y).toBeGreaterThanOrEqual(surface!.y)
        expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(surface!.y + surface!.height)
        await expect(locator).toBeVisible()
      }
      await capture(page, testInfo, `widget-${viewport.width}x${viewport.height}-dpr-${deviceScaleFactor}`)
      expect(failures).toEqual([])
      await context.close()
    }
  }
})

test('compact reference layout shows three prayers without overflow', async ({ browser }, testInfo) => {
  const context = await browser.newContext({ viewport: { width: 520, height: 480 }, deviceScaleFactor: 1.5 })
  const page = await context.newPage()
  const failures = watchRuntime(page)
  await seed(page)
  await page.clock.install({ time: new Date('2026-11-10T06:00:00Z') })
  await page.goto('/#/widget')
  await expect(page.locator('.widget-prayer-row:visible')).toHaveCount(3)
  await expect(page.locator('.widget-prayer-row:visible')).toHaveText([/Fajr/, /Dhuhr/, /Asr/])
  await expect(page.locator('.widget-menu')).toBeHidden()
  await expect(page.locator('.widget-footer')).toBeHidden()
  await expect(page.locator('.widget-next h2')).toHaveText('Asr')
  await expectWidgetContained(page)
  await capture(page, testInfo, 'widget-compact-520x480-dpr-1.5')
  expect(failures).toEqual([])
  await context.close()
})

test('horizontal reference layout separates clock, next prayer, and four other prayers', async ({ page }, testInfo) => {
  const failures = watchRuntime(page)
  await page.setViewportSize({ width: 900, height: 320 })
  await seed(page)
  await page.clock.install({ time: new Date('2026-11-10T06:00:00Z') })
  await page.goto('/#/widget')
  await expect(page.locator('.widget-prayer-row:visible')).toHaveCount(4)
  await expect(page.locator('.widget-prayer-row:visible')).toHaveText([/Fajr/, /Dhuhr/, /Maghrib/, /Isha/])
  await expect(page.locator('.widget-next h2')).toHaveText('Asr')
  await expect(page.locator('.widget-clock')).toBeVisible()
  await expect(page.locator('.widget-menu')).toBeHidden()
  await expectWidgetContained(page)
  const next = await page.locator('.widget-next').boundingBox()
  const list = await page.locator('.widget-prayer-list').boundingBox()
  expect(next).not.toBeNull()
  expect(list).not.toBeNull()
  expect(next!.x + next!.width).toBeLessThanOrEqual(list!.x)
  await capture(page, testInfo, 'widget-horizontal-900x320')
  expect(failures).toEqual([])
})

test('widget remains usable at the 300 by 260 minimum and returns to full size', async ({ page }) => {
  const failures = watchRuntime(page)
  await seed(page)
  await page.clock.install({ time: new Date('2026-11-10T06:00:00Z') })
  await page.setViewportSize({ width: 300, height: 260 })
  await page.goto('/#/widget')
  await expect(page.locator('.widget-clock')).toBeVisible()
  await expect(page.locator('.widget-next')).toBeVisible()
  await expect(page.locator('.widget-prayer-list')).toBeHidden()
  await expectWidgetContained(page)
  await page.setViewportSize({ width: 360, height: 560 })
  await expect(page.locator('.widget-prayer-row:visible')).toHaveCount(5)
  await expect(page.locator('.widget-footer')).toBeVisible()
  await expectWidgetContained(page)
  expect(failures).toEqual([])
})

test('native whole-surface dragging excludes controls and non-left buttons', async ({ page }) => {
  const failures = watchRuntime(page)
  await seed(page)
  await page.addInitScript(settings => {
    Object.assign(window, {
      __widgetDragCalls: 0,
      __TAURI__: {
        core: { invoke: (command: string) => {
          if (command === 'get_settings') return Promise.resolve({ settings, recoveredFromCorruption: false, sourceExists: true })
          if (command === 'get_audio_status') return Promise.resolve({ playbackState: 'idle', source: null, prayer: null, message: null, scheduleReady: true, scheduleRevision: null, nextTrigger: null, lastEvent: null })
          return Promise.resolve()
        } },
        event: { listen: () => Promise.resolve(() => {}) },
        window: { getCurrentWindow: () => ({
          label: 'widget',
          startDragging: () => {
            const target = window as Window & { __widgetDragCalls: number }
            target.__widgetDragCalls += 1
            return Promise.resolve()
          },
        }) },
      },
    })
  }, configured)
  await page.clock.install({ time: new Date('2026-11-10T06:00:00Z') })
  await page.goto('/#/widget')
  await expect(page.locator('.widget-prayer-row')).toHaveCount(5)
  const dragCalls = () => page.evaluate(() => (window as Window & { __widgetDragCalls: number }).__widgetDragCalls)
  await page.locator('.widget-brand').dispatchEvent('mousedown', { button: 0 })
  await page.locator('.widget-clock > strong').dispatchEvent('mousedown', { button: 0 })
  await expect.poll(dragCalls).toBe(2)
  await page.locator('.widget-location-button').dispatchEvent('mousedown', { button: 0 })
  await page.getByLabel('Widget actions').dispatchEvent('mousedown', { button: 0 })
  await page.locator('.widget-next').dispatchEvent('mousedown', { button: 2 })
  expect(await dragCalls()).toBe(2)
  expect(failures).toEqual([])
})

async function expectWidgetContained(page: Page) {
  const metrics = await page.evaluate(() => ({
    innerWidth,
    innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
    elements: [...document.querySelectorAll('.widget-surface, .widget-header, .widget-clock, .widget-next, .widget-next > strong')].map(element => ({
      className: element.className,
      x: element.getBoundingClientRect().x,
      y: element.getBoundingClientRect().y,
      width: element.getBoundingClientRect().width,
      height: element.getBoundingClientRect().height,
    })),
    overflowing: [...document.querySelectorAll('body *')].map(element => ({
      tag: element.tagName,
      className: element.className,
      left: element.getBoundingClientRect().left,
      right: element.getBoundingClientRect().right,
      scrollWidth: (element as HTMLElement).scrollWidth,
    })).filter(element => element.left < 0 || element.right > innerWidth + 1),
  }))
  expect(metrics.scrollWidth <= metrics.innerWidth && metrics.scrollHeight <= metrics.innerHeight, JSON.stringify(metrics, null, 2)).toBe(true)
  const surface = await page.locator('.widget-surface').boundingBox()
  expect(surface).not.toBeNull()
  expect(surface!.x).toBeGreaterThanOrEqual(0)
  expect(surface!.y).toBeGreaterThanOrEqual(0)
  expect(surface!.x + surface!.width).toBeLessThanOrEqual(await page.evaluate(() => innerWidth))
  expect(surface!.y + surface!.height).toBeLessThanOrEqual(await page.evaluate(() => innerHeight))
  for (const locator of await page.locator('.widget-header, .widget-clock, .widget-next, .widget-prayer-row:visible, .widget-footer:visible').all()) {
    const bounds = await locator.boundingBox()
    expect(bounds).not.toBeNull()
    expect(bounds!.x).toBeGreaterThanOrEqual(surface!.x)
    expect(bounds!.y).toBeGreaterThanOrEqual(surface!.y)
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(surface!.x + surface!.width + 1)
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(surface!.y + surface!.height + 1)
  }
}
