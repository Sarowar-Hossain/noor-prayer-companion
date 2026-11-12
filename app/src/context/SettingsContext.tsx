import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { loadSettings, persistSettings } from '@/services/settings'
import { appSettingsSchema, defaultSettings, type AppSettings } from '@/types/settings'
import { SettingsContext, type SettingsContextValue } from '@/context/settingsStore'

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<AppSettings>(defaultSettings)
  const [ready, setReady] = useState(false)
  const [recoveredFromCorruption, setRecovered] = useState(false)
  const [persistenceError, setPersistenceError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    let receivedSync = false
    let unlisten: (() => void) | undefined
    loadSettings().then(result => {
      if (!active || receivedSync) return
      setSettings(result.settings)
      setRecovered(result.recoveredFromCorruption)
    }).catch((error: unknown) => {
      if (active) setPersistenceError(error instanceof Error ? error.message : 'Settings could not be loaded')
    }).finally(() => { if (active) setReady(true) })

    const receiveSettings = (candidate: unknown) => {
      const parsed = appSettingsSchema.safeParse(candidate)
      if (!active || !parsed.success) return
      receivedSync = true
      setSettings(parsed.data)
    }
    if (window.__TAURI__) {
      window.__TAURI__.event.listen<AppSettings>('noor:settings-changed', event => receiveSettings(event.payload))
        .then(dispose => { if (active) unlisten = dispose; else dispose() })
    }
    const receiveBrowserSync = (event: StorageEvent) => {
      if (event.key !== 'noor.settings.v1' || !event.newValue) return
      try { receiveSettings(JSON.parse(event.newValue)) } catch { /* Ignore malformed external writes. */ }
    }
    window.addEventListener('storage', receiveBrowserSync)
    return () => {
      active = false
      unlisten?.()
      window.removeEventListener('storage', receiveBrowserSync)
    }
  }, [])

  const value = useMemo<SettingsContextValue>(() => ({
    settings,
    recoveredFromCorruption,
    persistenceError,
    updateSettings(recipe) {
      setSettings(current => {
        const next = recipe(current)
        persistSettings(next).then(() => {
          setPersistenceError(null)
        }).catch((error: unknown) => {
          setPersistenceError(error instanceof Error ? error.message : 'Settings could not be saved')
        })
        return next
      })
    },
  }), [persistenceError, recoveredFromCorruption, settings])

  if (!ready) return <div className="app-loading" role="status">Loading your preferences…</div>
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
}
