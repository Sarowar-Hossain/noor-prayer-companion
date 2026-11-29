import { useEffect, useState } from 'react'

/** Current time in milliseconds, refreshed every `intervalMs`. */
export function useClockMs(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(timer)
  }, [intervalMs])
  return now
}
