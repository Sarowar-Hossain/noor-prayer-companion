import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useSettings } from '@/context/settingsStore'
import { useAccount } from '@/hooks/use-account'
import { describeSyncError, syncOnce, type SyncStatus } from '@/services/sync'

const ROUND_MS = 5 * 60 * 1000
const AFTER_EDIT_MS = 3000

// Shared status so any page can show it.
let status: SyncStatus = { state: 'idle', lastSyncedAt: null }
const listeners = new Set<() => void>()
const setStatus = (next: SyncStatus) => { status = next; listeners.forEach(listener => listener()) }
export const useSyncStatus = () => useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l) } }, () => status)

let requestSync: (() => void) | null = null
/** Ask for a sync round now (e.g. after adding a library item). */
export const syncNow = () => requestSync?.()

/** Keeps the taskbar list in step with the account: on start, every 5 minutes, after edits and when the window regains focus. */
export function useReminderSync() {
  const account = useAccount()
  const { settings, updateSettings } = useSettings()
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  // updateSettings changes identity with every settings change; the sync loop must not restart for that.
  const updateRef = useRef(updateSettings)
  updateRef.current = updateSettings
  const running = useRef(false)
  const again = useRef(false)
  const [tick, setTick] = useState(0)
  const userId = account.status === 'signed-in' ? account.account.user.id : null

  useEffect(() => {
    if (!userId) return
    let disposed = false
    const run = async () => {
      if (running.current) { again.current = true; return }
      running.current = true
      setStatus({ ...status, state: 'syncing' })
      try {
        for (let round = 0; round < 3; round += 1) {
          const inStep = await syncOnce(userId, () => settingsRef.current, recipe => updateRef.current(recipe))
          if (inStep || disposed) break
        }
        setStatus({ state: 'idle', lastSyncedAt: Date.now() })
      } catch (error) {
        setStatus({ ...describeSyncError(error), lastSyncedAt: status.lastSyncedAt })
      } finally {
        running.current = false
        if (again.current && !disposed) { again.current = false; void run() }
      }
    }
    requestSync = () => { void run() }
    void run()
    const timer = window.setInterval(() => void run(), ROUND_MS)
    const onFocus = () => { if (document.visibilityState === 'visible') void run() }
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      disposed = true
      requestSync = null
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [userId, tick])

  // After the user edits the list or the rotation options, sync a moment later.
  const reminder = settings.taskbarReminder
  const syncedPart = JSON.stringify([reminder.items, reminder.intervalMinutes, reminder.shuffle, reminder.favoritesOnly, reminder.uiLanguage, reminder.schedule])
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    if (!userId) return
    const timer = window.setTimeout(() => requestSync?.(), AFTER_EDIT_MS)
    return () => window.clearTimeout(timer)
  }, [syncedPart, userId])

  return { retry: () => setTick(t => t + 1) }
}
