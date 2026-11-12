import { useEffect, useState } from 'react'
import { Temporal } from '@/services/prayer/temporal'

export function useNow(intervalMs = 1000): Temporal.Instant {
  const [now, setNow] = useState(() => Temporal.Now.instant())
  useEffect(() => {
    const reconcile = () => setNow(Temporal.Now.instant())
    const interval = window.setInterval(reconcile, intervalMs)
    const reconcileWhenVisible = () => {
      if (document.visibilityState === 'visible') reconcile()
    }
    window.addEventListener('focus', reconcile)
    document.addEventListener('visibilitychange', reconcileWhenVisible)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener('focus', reconcile)
      document.removeEventListener('visibilitychange', reconcileWhenVisible)
    }
  }, [intervalMs])
  return now
}
