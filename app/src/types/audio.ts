import type { PrayerName } from '@/types/settings'

export type PrayerEventStatus = 'scheduled' | 'playing' | 'stopped' | 'completed' | 'missed' | 'failed'

export interface PrayerEvent {
  occurrenceKey: string
  locationProfileId: string
  serviceLocalDate: string
  prayer: PrayerName
  scheduledInstant: string
  revision: string
  status: PrayerEventStatus
  updatedAt: number
  lastAttemptAt: number | null
  playbackStartedAt: number | null
  reason: string | null
}

export interface NextTrigger {
  occurrenceKey: string
  prayer: PrayerName
  effectiveInstant: string
  serviceLocalDate: string
}

export interface AudioStatus {
  playbackState: 'idle' | 'playing' | 'failed'
  source: 'preview' | 'scheduled' | null
  prayer: PrayerName | null
  message: string | null
  scheduleReady: boolean
  scheduleRevision: string | null
  nextTrigger: NextTrigger | null
  lastEvent: PrayerEvent | null
}

export const idleAudioStatus: AudioStatus = {
  playbackState: 'idle',
  source: null,
  prayer: null,
  message: null,
  scheduleReady: false,
  scheduleRevision: null,
  nextTrigger: null,
  lastEvent: null,
}
