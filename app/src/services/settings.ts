import { appSettingsSchema, defaultSettings, type AppSettings } from '@/types/settings'

const STORAGE_KEY = 'noor.settings.v1'
export type SettingsLoadResult = { settings: AppSettings; recoveredFromCorruption: boolean }
type NativeLoadResult = SettingsLoadResult & { sourceExists: boolean }

function readLegacySettings(): SettingsLoadResult {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { settings: defaultSettings, recoveredFromCorruption: false }
    const parsed = appSettingsSchema.safeParse(JSON.parse(raw))
    if (parsed.success) return { settings: parsed.data, recoveredFromCorruption: false }
  } catch {
    // Safe defaults below prevent invalid partial state from entering the UI.
  }
  return { settings: defaultSettings, recoveredFromCorruption: true }
}

export async function loadSettings(): Promise<SettingsLoadResult> {
  if (!window.__TAURI__) return readLegacySettings()
  const native = await window.__TAURI__.core.invoke<NativeLoadResult>('get_settings')
  if (!native.sourceExists) {
    const legacy = readLegacySettings()
    if (localStorage.getItem(STORAGE_KEY)) await persistSettings(legacy.settings)
    return legacy
  }
  const parsed = appSettingsSchema.safeParse(native.settings)
  if (!parsed.success) throw new Error('Native settings did not match the UI schema')
  return { settings: parsed.data, recoveredFromCorruption: native.recoveredFromCorruption }
}

let pendingSave: Promise<void> = Promise.resolve()

export function persistSettings(settings: AppSettings): Promise<void> {
  const validated = appSettingsSchema.parse(settings)
  const save = async () => {
    if (window.__TAURI__) {
      await window.__TAURI__.core.invoke<void>('save_settings', { json: validated })
    } else {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(validated))
    }
  }
  const result = pendingSave.then(save, save)
  pendingSave = result.catch(() => {})
  return result
}
