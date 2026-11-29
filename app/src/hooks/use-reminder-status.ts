import { useEffect, useState } from 'react'
import { isNativeApp, loadReminderStatus, type ReminderStatus } from '@/services/native'

/** Native reminder status, polled every 2 s while the window is visible. */
export function useReminderStatus(enabled = true): ReminderStatus | null {
  const [status, setStatus] = useState<ReminderStatus | null>(null)
  useEffect(() => {
    if (!enabled || !isNativeApp()) return
    let active = true
    const refresh = () => {
      if (document.visibilityState !== 'visible') return
      loadReminderStatus().then(next => { if (active) setStatus(next) }).catch(() => {})
    }
    refresh()
    const timer = window.setInterval(refresh, 2000)
    document.addEventListener('visibilitychange', refresh)
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh) }
  }, [enabled])
  return status
}
