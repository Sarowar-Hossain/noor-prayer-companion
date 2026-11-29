// Every UI test runs signed in (see signed-in.json) against a quiet fake Noor server,
// so the app never reaches a real network. Specs can add their own page.route() on
// top; later routes win. In tests that mock the native app (window.__TAURI__), the
// account commands are answered from the same stored preview account.
import { test as base, expect, type BrowserContext, type Page } from '@playwright/test'

export const API = 'http://127.0.0.1:4999'

/** Answers the API the way a healthy server with an empty account would. */
export async function routeQuietApi(target: Page | BrowserContext) {
  await target.route(`${API}/**`, async route => {
    const request = route.request()
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PATCH, DELETE' }
    if (request.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers: cors }); return }
    const path = new URL(request.url()).pathname
    const body = path === '/v1/auth/refresh'
      ? { accessToken: 'access', accessTokenExpiresIn: 900, refreshToken: 'test-refresh-token-rotated', deviceId: null }
      : path === '/v1/sync' && request.method() === 'GET' ? { changes: [], next: 0, hasMore: false }
      : path === '/v1/sync' ? { applied: [], conflicts: [], rejected: [] }
      : {}
    await route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(body) })
  })
}

/** Wraps a mocked window.__TAURI__ so account_get/set/clear use the preview account in localStorage. */
export async function nativeAccountShim(target: Page | BrowserContext) {
  await target.addInitScript(() => {
    let tauri: unknown
    Object.defineProperty(window, '__TAURI__', {
      configurable: true,
      get: () => tauri,
      set: (value: { core: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> } }) => {
        const original = value.core.invoke
        value.core.invoke = (command, args) => {
          if (command === 'account_get') return Promise.resolve(JSON.parse(localStorage.getItem('noor.account.preview') ?? 'null'))
          if (command === 'account_set') { localStorage.setItem('noor.account.preview', JSON.stringify(args?.account)); return Promise.resolve() }
          if (command === 'account_clear') { localStorage.removeItem('noor.account.preview'); return Promise.resolve() }
          return original(command, args)
        }
        tauri = value
      },
    })
  })
}

export const test = base.extend({
  // `provide` is Playwright's fixture callback (named so the React hooks lint rule does not mistake it for React's `use`).
  page: async ({ page }, provide) => {
    await routeQuietApi(page)
    await nativeAccountShim(page)
    await provide(page)
  },
})

export { expect }
export type { Page, Route, TestInfo } from '@playwright/test'
