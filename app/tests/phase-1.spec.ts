import { expect, test, type Page, type TestInfo } from './fixtures/test'
import { routeQuietApi } from './fixtures/test'
import { defaultSettings } from '../src/types/settings'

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

async function capture(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(`${name}.png`)
  await page.screenshot({ path, fullPage: true, animations: 'disabled' })
  await testInfo.attach(name, { path, contentType: 'image/png' })
}

test('five-step onboarding supports keyboard input and survives reload', async ({ page }, testInfo) => {
  const failures = watchRuntime(page)
  await page.goto('/')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await capture(page, testInfo, '01-welcome')

  await page.getByRole('button', { name: 'Get started' }).press('Enter')
  await expect(dialog).toContainText('Your prayer location')
  await capture(page, testInfo, '02-location')
  const search = dialog.getByLabel('Search the offline city catalog')
  await search.focus()
  await search.pressSequentially('Wuhan')
  const wuhan = dialog.getByRole('button', { name: /Wuhan, Hubei/ })
  await wuhan.focus()
  await wuhan.press('Enter')
  await expect(dialog.getByRole('button', { name: 'Continue' })).toBeEnabled()
  await dialog.getByRole('button', { name: 'Continue' }).press('Enter')
  await expect(dialog).toContainText('Review prayer settings')
  expect(Math.round((await dialog.boundingBox())!.width)).toBe(760)
  await expect(dialog.getByRole('table')).toContainText('Fajr')
  await expect(dialog.getByRole('table')).toContainText('Isha')
  await capture(page, testInfo, '03-prayer-settings')
  await dialog.getByRole('button', { name: 'Continue' }).press('Enter')
  await expect(dialog).toContainText('Adhan, on your terms')
  await page.getByRole('switch', { name: 'Enable automatic adhan during setup' }).press('Space')
  await expect(page.getByRole('switch', { name: 'Enable automatic adhan during setup' })).toBeChecked()
  await capture(page, testInfo, '04-adhan')

  await page.getByRole('button', { name: 'Continue' }).press('Enter')
  await expect(dialog).toContainText('Your desktop companion')
  await page.getByRole('switch', { name: 'Show widget during setup' }).press('Space')
  await expect(page.getByRole('switch', { name: 'Show widget during setup' })).not.toBeChecked()
  await capture(page, testInfo, '05-widget')
  await page.getByRole('button', { name: 'Back' }).press('Enter')
  await expect(dialog).toContainText('Adhan, on your terms')
  await expect(page.getByRole('switch', { name: 'Enable automatic adhan during setup' })).toBeChecked()
  await page.getByRole('button', { name: 'Continue' }).press('Enter')
  await expect(page.getByRole('switch', { name: 'Show widget during setup' })).not.toBeChecked()
  await page.getByRole('button', { name: 'Finish setup' }).press('Enter')
  await expect(dialog).toHaveCount(0)

  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('noor.settings.v1')!))
  expect(saved).toMatchObject({ onboardingSeen: true, location: { id: 'wuhan-cn', timeZone: 'Asia/Shanghai' }, prayer: { methodId: 'muslimWorldLeague' }, audio: { masterEnabled: true }, widget: { shown: false } })
  await page.reload()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.prayer-row')).toHaveCount(5)
  for (const time of await page.locator('.prayer-row time').all()) await expect(time).not.toHaveText('—:—')
  await expect(page.locator('.next-prayer')).toBeVisible()
  await capture(page, testInfo, '06-configured-overview')
  await page.getByRole('link', { name: 'General Settings' }).press('Enter')
  await page.getByRole('button', { name: 'Review welcome' }).press('Enter')
  await expect(dialog).toContainText('STEP 1 OF 5')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Review welcome' })).toBeFocused()
  expect(failures).toEqual([])
})

test('375 px layout and mobile navigation cover every route without overflow', async ({ page }, testInfo) => {
  const failures = watchRuntime(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.addInitScript(settings => {
    localStorage.setItem('noor.settings.v1', JSON.stringify(settings))
  }, { ...defaultSettings, onboardingSeen: true })
  await page.goto('/')

  const routes = [
    ['Overview', 'Overview'],
    ['Adhan & Audio', 'Adhan & Audio'],
    ['Location & Calculation', 'Location & Calculation'],
    ['Appearance & Widget', 'Appearance & Widget'],
    ['Taskbar Reminder', 'Taskbar Reminder'],
    ['General Settings', 'General Settings'],
  ] as const

  for (const [index, [link, heading]] of routes.entries()) {
    if (index > 0) {
      await page.getByRole('button', { name: 'Open navigation' }).click()
      await page.getByRole('link', { name: link, exact: true }).click()
    }
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
    const dimensions = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth }))
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.width)
    await capture(page, testInfo, `mobile-${index + 1}-${link.toLowerCase().replaceAll(' ', '-').replaceAll('&', 'and')}`)
  }
  expect(failures).toEqual([])
})

test('desktop Tab order reaches every route and preference without a mouse', async ({ page }) => {
  const failures = watchRuntime(page)
  await page.addInitScript(settings => {
    localStorage.setItem('noor.settings.v1', JSON.stringify(settings))
  }, { ...defaultSettings, onboardingSeen: true })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()

  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused()
  const routes = ['Overview', 'Adhan & Audio', 'Location & Calculation', 'Appearance & Widget', 'Taskbar Reminder', 'General Settings'] as const
  for (const [index, label] of routes.entries()) {
    await page.keyboard.press('Tab')
    const link = page.getByRole('link', { name: label, exact: true })
    await expect(link).toBeFocused()
    if (index === 0) await expect(link).toHaveCSS('outline-style', 'solid')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: label, exact: true })).toBeVisible()
  }
  // Account is the last navigation link; the signed-in card and its menu button follow, then the page content.
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Account', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: /^Signed in as Tester/ })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeFocused()

  await page.keyboard.press('Tab')
  await expect(page.getByRole('switch', { name: 'Launch Noor at Windows sign-in' })).toBeFocused()
  await page.keyboard.press('Space')
  await expect(page.getByRole('switch', { name: 'Launch Noor at Windows sign-in' })).toBeChecked()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('switch', { name: 'Close dashboard to tray' })).toBeFocused()
  await page.keyboard.press('Space')
  await expect(page.getByRole('switch', { name: 'Close dashboard to tray' })).not.toBeChecked()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('switch', { name: 'Use 24-hour clock' })).toBeFocused()
  await page.keyboard.press('Space')
  await expect(page.getByRole('switch', { name: 'Use 24-hour clock' })).toBeChecked()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Review welcome' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Review welcome' })).toBeFocused()

  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('noor.settings.v1')!))
  expect(saved).toMatchObject({ closeToTray: false, clockFormat: '24h', launchAtSignIn: true })
  expect(failures).toEqual([])
})

test('mobile menu skips hidden links, traps focus, and restores focus on Escape', async ({ page }) => {
  const failures = watchRuntime(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.addInitScript(settings => {
    localStorage.setItem('noor.settings.v1', JSON.stringify(settings))
  }, { ...defaultSettings, onboardingSeen: true })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()

  const openButton = page.getByRole('button', { name: 'Open navigation' })
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(openButton).toBeFocused()
  await page.keyboard.press('Enter')

  const menu = page.getByRole('dialog', { name: 'Navigation menu' })
  const closeButton = menu.getByRole('button', { name: 'Close navigation' })
  await expect(menu).toBeVisible()
  await expect(closeButton).toBeFocused()
  // The trap wraps backwards to the last control, the account menu button.
  await page.keyboard.press('Shift+Tab')
  await expect(menu.getByRole('button', { name: 'Account menu' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(closeButton).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(menu.getByRole('link', { name: 'Overview', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(menu.getByRole('link', { name: 'Adhan & Audio' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(menu).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Adhan & Audio', exact: true })).toBeVisible()
  await expect(page.locator('#main-content')).toBeFocused()

  await page.keyboard.press('Shift+Tab')
  await expect(openButton).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(closeButton).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(openButton).toBeFocused()
  expect(failures).toEqual([])
})

test('125%, 150%, and 200% emulated DPI keep every route usable', async ({ browser }, testInfo) => {
  const routes = ['Overview', 'Adhan & Audio', 'Location & Calculation', 'Appearance & Widget', 'Taskbar Reminder', 'General Settings'] as const
  for (const scale of [1.25, 1.5, 2]) {
    const context = await browser.newContext({
      baseURL: 'http://127.0.0.1:4173',
      viewport: { width: 1180, height: 760 },
      deviceScaleFactor: scale,
    })
    await routeQuietApi(context)
    const page = await context.newPage()
    const failures = watchRuntime(page)
    await page.addInitScript(settings => {
      localStorage.setItem('noor.settings.v1', JSON.stringify(settings))
    }, { ...defaultSettings, onboardingSeen: true })
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()
    expect(await page.evaluate(() => devicePixelRatio)).toBe(scale)

    for (const label of routes) {
      if (label !== 'Overview') await page.getByRole('link', { name: label, exact: true }).click()
      await expect(page.getByRole('heading', { name: label, exact: true })).toBeVisible()
      await expectNoHorizontalOverflow(page)
      if (label === 'Overview') await expectPrayerRowsFit(page)
      await capture(page, testInfo, `dpi-${scale.toString().replace('.', '_')}-${label.toLowerCase().replaceAll(' ', '-').replaceAll('&', 'and')}`)
    }
    expect(failures).toEqual([])
    await context.close()
  }
})

test('resizing across navigation and layout breakpoints preserves prayer content', async ({ page }, testInfo) => {
  const failures = watchRuntime(page)
  await page.addInitScript(settings => {
    localStorage.setItem('noor.settings.v1', JSON.stringify(settings))
  }, { ...defaultSettings, onboardingSeen: true })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()

  const sizes = [
    { width: 375, height: 812 },
    { width: 760, height: 560 },
    { width: 761, height: 560 },
    { width: 1000, height: 640 },
    { width: 1001, height: 640 },
    { width: 1440, height: 900 },
  ]
  for (const size of sizes) {
    await page.setViewportSize(size)
    await expectNoHorizontalOverflow(page)
    await expectPrayerRowsFit(page)
    await capture(page, testInfo, `resize-${size.width}x${size.height}`)
  }
  expect(failures).toEqual([])
})

async function expectNoHorizontalOverflow(page: Page) {
  const dimensions = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth }))
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.width)
}

async function expectPrayerRowsFit(page: Page) {
  const rows = page.locator('.prayer-row')
  await expect(rows).toHaveCount(5)
  for (const [index, name] of ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'].entries()) {
    const row = rows.nth(index)
    await expect(row).toContainText(name)
    expect(await row.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  }
}
