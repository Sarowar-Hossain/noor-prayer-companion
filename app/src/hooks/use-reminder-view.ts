import { useEffect, useState } from 'react'
import { useSettings } from '@/context/settingsStore'
import { loadReminderView, type ReminderView } from '@/services/native'

/** What the taskbar is showing, resolved by the native app and refreshed on every settings change. */
export function useReminderView(): { view: ReminderView | null; loading: boolean } {
  const { settings } = useSettings()
  const [view, setView] = useState<ReminderView | null>(null)
  const [loading, setLoading] = useState(true)
  const reminder = settings.taskbarReminder
  useEffect(() => {
    let active = true
    loadReminderView().then(next => { if (active) setView(next) }).catch(() => {}).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [reminder])
  return { view, loading }
}
