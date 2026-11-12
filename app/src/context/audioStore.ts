import { createContext, useContext } from 'react'
import type { AudioStatus } from '@/types/audio'
import type { PrayerName } from '@/types/settings'

export type AudioContextValue = {
  status: AudioStatus
  error: string | null
  native: boolean
  preview: (prayer?: PrayerName) => Promise<void>
  stop: () => Promise<void>
  clearDiagnosticHistory: () => Promise<number>
}

export const AudioContext = createContext<AudioContextValue | null>(null)

export function useAudio() {
  const value = useContext(AudioContext)
  if (!value) throw new Error('useAudio must be used within AudioProvider')
  return value
}
