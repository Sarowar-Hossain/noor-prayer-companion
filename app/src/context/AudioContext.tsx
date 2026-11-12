import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AudioContext, type AudioContextValue } from '@/context/audioStore'
import { useSettings } from '@/context/settingsStore'
import { useNow } from '@/hooks/use-now'
import { usePrayerSchedule } from '@/hooks/use-prayer-schedule'
import { idleAudioStatus, type AudioStatus } from '@/types/audio'
import type { PrayerName } from '@/types/settings'

export function AudioProvider({ children }: { children: ReactNode }) {
  const { settings } = useSettings()
  const now = useNow()
  const { snapshot, error: scheduleError } = usePrayerSchedule(settings.location, settings.prayer, now)
  const [status, setStatus] = useState<AudioStatus>(idleAudioStatus)
  const [commandError, setCommandError] = useState<string | null>(null)
  const browserAudio = useRef<HTMLAudioElement | null>(null)
  const native = Boolean(window.__TAURI__)

  const stopBrowser = useCallback(() => {
    const audio = browserAudio.current
    if (audio) {
      audio.pause()
      audio.currentTime = 0
      browserAudio.current = null
    }
    setStatus(current => ({ ...current, playbackState: 'idle', source: null, prayer: null, message: null }))
  }, [])

  useEffect(() => {
    if (!native || !snapshot) return
    let active = true
    window.__TAURI__!.core.invoke<void>('replace_prayer_schedule', { snapshot }).then(() => {
      if (active) setCommandError(null)
    }).catch((error: unknown) => {
      if (active) setCommandError(error instanceof Error ? error.message : String(error))
    })
    return () => { active = false }
  }, [native, snapshot])

  useEffect(() => {
    if (!native) return
    let active = true
    let receivedEvent = false
    let unlisten: (() => void) | undefined
    window.__TAURI__!.event.listen<AudioStatus>('noor:audio-changed', event => {
      if (!active) return
      receivedEvent = true
      setStatus(event.payload)
    }).then(dispose => { if (active) unlisten = dispose; else dispose() })
    window.__TAURI__!.core.invoke<AudioStatus>('get_audio_status').then(current => {
      if (active && !receivedEvent) setStatus(current)
    }).catch((error: unknown) => {
      if (active) setCommandError(error instanceof Error ? error.message : String(error))
    })
    return () => { active = false; unlisten?.() }
  }, [native])

  useEffect(() => {
    if (!native && !settings.audio.masterEnabled && browserAudio.current) queueMicrotask(stopBrowser)
  }, [native, settings.audio.masterEnabled, stopBrowser])

  useEffect(() => () => {
    browserAudio.current?.pause()
    browserAudio.current = null
  }, [])

  const preview = useCallback(async (prayer?: PrayerName) => {
    setCommandError(null)
    if (native) {
      try {
        await window.__TAURI__!.core.invoke<void>('preview_audio', { prayer: prayer ?? null })
      } catch (error) {
        setCommandError(error instanceof Error ? error.message : String(error))
      }
      return
    }
    stopBrowser()
    const audio = new Audio('/audio/beautiful-adhan-adam-synagda.ogg')
    audio.volume = settings.audio.appVolume
    browserAudio.current = audio
    audio.onended = () => {
      if (browserAudio.current === audio) stopBrowser()
    }
    audio.onerror = () => {
      if (browserAudio.current !== audio) return
      browserAudio.current = null
      setStatus(current => ({ ...current, playbackState: 'failed', source: null, prayer: null, message: 'The bundled recitation could not be played in this browser.' }))
    }
    try {
      await audio.play()
      if (browserAudio.current !== audio) return
      setStatus(current => ({ ...current, playbackState: 'playing', source: 'preview', prayer: prayer ?? null, message: null }))
    } catch (error) {
      if (browserAudio.current === audio) browserAudio.current = null
      setCommandError(error instanceof Error ? error.message : 'Audio preview could not start.')
    }
  }, [native, settings.audio.appVolume, stopBrowser])

  const stop = useCallback(async () => {
    setCommandError(null)
    if (!native) {
      stopBrowser()
      return
    }
    try {
      await window.__TAURI__!.core.invoke<void>('stop_audio')
    } catch (error) {
      setCommandError(error instanceof Error ? error.message : String(error))
    }
  }, [native, stopBrowser])

  const clearDiagnosticHistory = useCallback(async () => {
    setCommandError(null)
    if (!native) return 0
    try {
      return await window.__TAURI__!.core.invoke<number>('clear_diagnostic_history')
    } catch (error) {
      setCommandError(error instanceof Error ? error.message : String(error))
      throw error
    }
  }, [native])

  const value = useMemo<AudioContextValue>(() => ({
    status: native ? status : {
      ...status,
      scheduleReady: Boolean(snapshot),
      scheduleRevision: snapshot?.revision ?? null,
      nextTrigger: null,
      lastEvent: null,
    },
    error: scheduleError ?? commandError ?? status.message,
    native,
    preview,
    stop,
    clearDiagnosticHistory,
  }), [clearDiagnosticHistory, commandError, native, preview, scheduleError, snapshot, status, stop])

  return <AudioContext.Provider value={value}>{children}</AudioContext.Provider>
}
