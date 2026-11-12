import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadSettings, persistSettings } from '@/services/settings'
import { defaultSettings } from '@/types/settings'

const STORAGE_KEY = 'noor.settings.v1'

class MemoryStorage implements Storage {
  private values = new Map<string, string>()
  get length() { return this.values.size }
  clear() { this.values.clear() }
  getItem(key: string) { return this.values.get(key) ?? null }
  key(index: number) { return [...this.values.keys()][index] ?? null }
  removeItem(key: string) { this.values.delete(key) }
  setItem(key: string, value: string) { this.values.set(key, value) }
}

const nativeInvoke = vi.fn()
let localStorageMock: MemoryStorage

beforeEach(() => {
  localStorageMock = new MemoryStorage()
  nativeInvoke.mockReset()
  vi.stubGlobal('localStorage', localStorageMock)
  vi.stubGlobal('window', {})
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function useNative(result: unknown) {
  nativeInvoke.mockImplementation((command: string) => {
    if (command === 'get_settings') return Promise.resolve(result)
    if (command === 'save_settings') return Promise.resolve()
    return Promise.reject(new Error(`Unexpected command: ${command}`))
  })
  vi.stubGlobal('window', { __TAURI__: { core: { invoke: nativeInvoke } } })
}

describe('settings persistence', () => {
  it('uses defaults and local storage only for browser development', async () => {
    await expect(loadSettings()).resolves.toEqual({ settings: defaultSettings, recoveredFromCorruption: false })
    await persistSettings({ ...defaultSettings, clockFormat: '24h' })
    expect(JSON.parse(localStorageMock.getItem(STORAGE_KEY)!).clockFormat).toBe('24h')
    expect(nativeInvoke).not.toHaveBeenCalled()
  })

  it('migrates valid legacy preferences when no native file exists', async () => {
    const legacy = { ...defaultSettings, onboardingSeen: true, clockFormat: '24h' as const }
    localStorageMock.setItem(STORAGE_KEY, JSON.stringify(legacy))
    useNative({ settings: defaultSettings, recoveredFromCorruption: false, sourceExists: false })

    await expect(loadSettings()).resolves.toEqual({ settings: legacy, recoveredFromCorruption: false })
    expect(nativeInvoke).toHaveBeenNthCalledWith(1, 'get_settings')
    expect(nativeInvoke).toHaveBeenNthCalledWith(2, 'save_settings', { json: legacy })
  })

  it('does not migrate legacy data over an existing native file', async () => {
    const native = { ...defaultSettings, onboardingSeen: true }
    localStorageMock.setItem(STORAGE_KEY, JSON.stringify({ ...defaultSettings, clockFormat: '24h' }))
    useNative({ settings: native, recoveredFromCorruption: false, sourceExists: true })

    await expect(loadSettings()).resolves.toEqual({ settings: native, recoveredFromCorruption: false })
    expect(nativeInvoke).toHaveBeenCalledTimes(1)
    expect(nativeInvoke).toHaveBeenCalledWith('get_settings')
  })

  it('reports native corruption and rejects invalid native schemas', async () => {
    useNative({ settings: defaultSettings, recoveredFromCorruption: true, sourceExists: true })
    await expect(loadSettings()).resolves.toEqual({ settings: defaultSettings, recoveredFromCorruption: true })

    useNative({ settings: { ...defaultSettings, schemaVersion: 2 }, recoveredFromCorruption: false, sourceExists: true })
    await expect(loadSettings()).rejects.toThrow('Native settings did not match the UI schema')
    expect(nativeInvoke).not.toHaveBeenCalledWith('save_settings', expect.anything())
  })

  it('serializes writes so rapid changes reach native storage in order', async () => {
    let releaseFirst!: () => void
    const firstPending = new Promise<void>(resolve => { releaseFirst = resolve })
    nativeInvoke.mockImplementation(() => firstPending)
    vi.stubGlobal('window', { __TAURI__: { core: { invoke: nativeInvoke } } })

    const first = persistSettings({ ...defaultSettings, clockFormat: '12h' })
    const second = persistSettings({ ...defaultSettings, clockFormat: '24h' })
    await Promise.resolve()
    expect(nativeInvoke).toHaveBeenCalledTimes(1)

    releaseFirst()
    await Promise.all([first, second])
    expect(nativeInvoke).toHaveBeenCalledTimes(2)
    expect(nativeInvoke).toHaveBeenLastCalledWith('save_settings', {
      json: { ...defaultSettings, clockFormat: '24h' },
    })
  })
})
