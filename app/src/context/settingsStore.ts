import { createContext, useContext } from 'react'
import type { AppSettings } from '@/types/settings'

export type SettingsContextValue = {
  settings: AppSettings
  recoveredFromCorruption: boolean
  persistenceError: string | null
  updateSettings: (recipe: (current: AppSettings) => AppSettings) => void
}

export const SettingsContext = createContext<SettingsContextValue | null>(null)

export function useSettings() {
  const value = useContext(SettingsContext)
  if (!value) throw new Error('useSettings must be used within SettingsProvider')
  return value
}
