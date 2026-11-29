// The signed-in Noor account and the API client.
//
// - The refresh token (60 days, single use) lives in the native app, encrypted with
//   Windows DPAPI (src-tauri/src/account.rs). In a plain browser preview it lives in
//   localStorage (development and UI tests only).
// - The access token (15 minutes) is kept only in memory.
// - Offline, a stored account still counts as signed in: the app keeps working and
//   syncs when the server is reachable again.

/** Production server; development (`npm run dev`) talks to a local server. `VITE_NOOR_API_URL` overrides both. */
export const PRODUCTION_API_URL = 'https://noor-api.saeedglobalservices.com'
export const API_URL: string = (import.meta.env.VITE_NOOR_API_URL as string | undefined)?.replace(/\/$/, '')
  || (import.meta.env.DEV ? 'http://127.0.0.1:8787' : PRODUCTION_API_URL)

export type AccountUser = {
  id: string
  email: string
  emailVerified: boolean
  displayName: string
  avatarUrl: string | null
  locale: string
  role: string
  personalization: boolean
  createdAt: string
}

export type StoredAccount = { serverUrl: string; refreshToken: string; deviceId: string | null; user: AccountUser }

type TokenResponse = { user?: AccountUser; accessToken: string; accessTokenExpiresIn: number; refreshToken: string; deviceId: string | null }

export class ApiError extends Error {
  status: number
  code: string
  details?: unknown
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

/** The server could not be reached (offline, server down). */
export class OfflineError extends Error {
  constructor() { super('Noor could not reach its server. Check your internet connection and try again.') }
}

const PREVIEW_KEY = 'noor.account.preview'

const storage = {
  async load(): Promise<StoredAccount | null> {
    if (window.__TAURI__) return window.__TAURI__.core.invoke<StoredAccount | null>('account_get')
    try { return JSON.parse(localStorage.getItem(PREVIEW_KEY) ?? 'null') as StoredAccount | null } catch { return null }
  },
  async save(account: StoredAccount): Promise<void> {
    if (window.__TAURI__) { await window.__TAURI__.core.invoke('account_set', { account }); return }
    localStorage.setItem(PREVIEW_KEY, JSON.stringify(account))
  },
  async clear(): Promise<void> {
    if (window.__TAURI__) { await window.__TAURI__.core.invoke('account_clear'); return }
    localStorage.removeItem(PREVIEW_KEY)
  },
}

export type AccountState = { status: 'loading' } | { status: 'signed-out'; reason?: string } | { status: 'signed-in'; account: StoredAccount }

type Listener = () => void

function deviceInfo() {
  return { platform: 'windows' as const, name: 'Windows PC', appVersion: '0.1.0' }
}

class AccountService {
  private state: AccountState = { status: 'loading' }
  private listeners = new Set<Listener>()
  private accessToken: string | null = null
  private accessExpiresAt = 0
  private refreshing: Promise<void> | null = null

  constructor() {
    void storage.load().then(account => {
      // A record for another server (e.g. a dev build) does not sign in here.
      this.set(account && account.serverUrl === API_URL ? { status: 'signed-in', account } : { status: 'signed-out' })
    }).catch(() => this.set({ status: 'signed-out' }))
  }

  getState = (): AccountState => this.state
  subscribe = (listener: Listener): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }

  private set(state: AccountState) {
    this.state = state
    for (const listener of this.listeners) listener()
  }

  private async raw(method: string, path: string, body?: unknown, token?: string | null): Promise<unknown> {
    let response: Response
    try {
      response = await fetch(`${API_URL}${path}`, {
        method,
        headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    } catch {
      throw new OfflineError()
    }
    if (response.status === 204) return null
    const json = await response.json().catch(() => null) as { error?: { code: string; message: string; details?: unknown } } | null
    if (!response.ok) throw new ApiError(response.status, json?.error?.code ?? 'error', json?.error?.message ?? `Request failed (${response.status})`, json?.error?.details)
    return json
  }

  /**
   * Saves of the stored account run one after another. The refresh token is single use: a slower
   * save that carried an older token must never land after a newer one.
   */
  private saving: Promise<unknown> = Promise.resolve()
  private serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.saving.then(task, task)
    this.saving = run.catch(() => {})
    return run
  }

  private adopt(tokens: TokenResponse, user?: AccountUser): Promise<void> {
    return this.serial(async () => {
      const previous = this.state.status === 'signed-in' ? this.state.account : null
      const account: StoredAccount = {
        serverUrl: API_URL,
        refreshToken: tokens.refreshToken,
        deviceId: tokens.deviceId ?? previous?.deviceId ?? null,
        user: user ?? tokens.user ?? previous!.user,
      }
      // Persist before using: a refresh token that was rotated but not saved would sign the user out next start.
      await storage.save(account)
      this.accessToken = tokens.accessToken
      this.accessExpiresAt = Date.now() + (tokens.accessTokenExpiresIn - 30) * 1000
      this.set({ status: 'signed-in', account })
    })
  }

  /** Stores a changed profile in the signed-in account (same account only) and tells the screens. */
  private storeUser(user: AccountUser): Promise<void> {
    return this.serial(async () => {
      const state = this.state
      if (state.status !== 'signed-in' || state.account.user.id !== user.id) return
      if (JSON.stringify(state.account.user) === JSON.stringify(user)) return
      const account = { ...state.account, user }
      await storage.save(account)
      this.set({ status: 'signed-in', account })
    })
  }

  async signIn(email: string, password: string) {
    await this.adopt(await this.raw('POST', '/v1/auth/login', { email, password, device: deviceInfo() }) as TokenResponse)
  }

  async register(email: string, password: string, displayName: string) {
    await this.adopt(await this.raw('POST', '/v1/auth/register', { email, password, displayName: displayName || undefined, device: deviceInfo() }) as TokenResponse)
  }

  /** Desktop Google sign-in: browser + loopback listener + PKCE (see server/src/routes/google-flow.ts). */
  async signInWithGoogle(onWaiting?: () => void) {
    const tauri = window.__TAURI__
    if (!tauri) throw new Error('Google sign-in works in the Noor app for Windows.')
    const verifier = randomUrlSafe(48)
    const challenge = await sha256Url(verifier)
    const state = randomUrlSafe(24)
    const port = await tauri.core.invoke<number>('sign_in_loopback_start')
    try {
      const url = `${API_URL}/v1/auth/google/start?${new URLSearchParams({ port: String(port), state, challenge })}`
      // Ask the server first: if Google is not set up, say so instead of opening an error page.
      const check = await fetch(url, { redirect: 'manual' }).catch(() => null)
      if (!check) throw new OfflineError()
      if (check.status === 503 || check.status === 400) {
        const body = await check.json().catch(() => null) as { error?: { message?: string } } | null
        throw new Error(body?.error?.message ?? 'Google sign-in is not available right now.')
      }
      await tauri.core.invoke('open_sign_in_url', { url })
      onWaiting?.()
      const result = await tauri.core.invoke<{ code?: string; state?: string; error?: string }>('sign_in_loopback_wait', { port })
      if (result.state !== state) throw new Error('Sign-in did not complete. Please try again.')
      if (result.error) throw new Error(result.error === 'access_denied' ? 'Google sign-in was cancelled.' : 'Google sign-in did not complete. Please try again.')
      if (!result.code) throw new Error('Google sign-in did not complete. Please try again.')
      await this.adopt(await this.raw('POST', '/v1/auth/exchange', { code: result.code, verifier, device: deviceInfo() }) as TokenResponse)
    } finally {
      void tauri.core.invoke('sign_in_loopback_cancel', { port }).catch(() => {})
    }
  }

  /** A valid access token, refreshing (once, shared) when needed. */
  private async token(): Promise<string> {
    if (this.accessToken && Date.now() < this.accessExpiresAt) return this.accessToken
    await this.refresh()
    return this.accessToken!
  }

  private refresh(): Promise<void> {
    this.refreshing ??= (async () => {
      const state = this.state
      if (state.status !== 'signed-in') throw new ApiError(401, 'unauthorized', 'Sign in required')
      try {
        await this.adopt(await this.raw('POST', '/v1/auth/refresh', { refreshToken: state.account.refreshToken }) as TokenResponse)
      } catch (error) {
        // (Not when the user already signed out or deleted the account meanwhile: that reason is the right one.)
        if (error instanceof ApiError && error.status === 401 && this.state.status === 'signed-in') await this.forget('Your session ended. Please sign in again.')
        throw error
      }
    })().finally(() => { this.refreshing = null })
    return this.refreshing
  }

  /** Authenticated request; retries once after refreshing an expired access token. */
  async api<T>(method: string, path: string, body?: unknown): Promise<T> {
    try {
      return await this.raw(method, path, body, await this.token()) as T
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401 || error.code === 'invalid_credentials') throw error
      this.accessToken = null
      return await this.raw(method, path, body, await this.token()) as T
    }
  }

  async updateProfile(change: Partial<Pick<AccountUser, 'displayName' | 'locale' | 'personalization'>>) {
    const { user } = await this.api<{ user: AccountUser }>('PATCH', '/v1/me', change)
    await this.storeUser(user)
    return user
  }

  /** Picks up profile changes made elsewhere (name, picture, role). Quietly does nothing when offline. */
  async refreshProfile() {
    const result = await this.api<{ user?: AccountUser } | null>('GET', '/v1/me')
    if (result?.user) await this.storeUser(result.user)
  }

  async signOut() {
    await this.api('POST', '/v1/auth/logout').catch(() => {})
    await this.forget()
  }

  async deleteAccount() {
    await this.api('DELETE', '/v1/me', { confirm: 'DELETE' })
    await this.forget('Your account was deleted.')
  }

  private async forget(reason?: string) {
    this.accessToken = null
    this.accessExpiresAt = 0
    await storage.clear().catch(() => {})
    // Nothing from this account may stay behind in the sync cache (the next person to sign in starts clean).
    for (const key of Object.keys(localStorage)) if (key.startsWith(SYNC_PREFIX)) localStorage.removeItem(key)
    this.set({ status: 'signed-out', reason })
  }
}

export const SYNC_PREFIX = 'noor.sync.v1:'
/** Id of the account whose list this PC's taskbar messages belong to (see use-reminder-sync). */
export const SYNC_OWNER_KEY = 'noor.sync.owner'

function randomUrlSafe(bytes: number): string {
  const data = crypto.getRandomValues(new Uint8Array(bytes))
  return base64Url(data)
}

async function sha256Url(value: string): Promise<string> {
  return base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))))
}

function base64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export const accountService = new AccountService()
