import { useCallback, useEffect, useState } from 'react'
import { useSettings } from '@/context/settingsStore'
import { loadDetailView, onReminderDetailOpened, type ReminderView } from '@/services/native'

/** The message on the taskbar the user clicked; reloads whenever the card reopens or settings change. */
export function useDetailView(): { view: ReminderView | null; loading: boolean; reload: () => void } {
  const { settings } = useSettings()
  const [view, setView] = useState<ReminderView | null>(null)
  const [loading, setLoading] = useState(true)
  const reminder = settings.taskbarReminder
  const reload = useCallback(() => {
    loadDetailView().then(setView).catch(() => {}).finally(() => setLoading(false))
  }, [])
  useEffect(() => { reload() }, [reload, reminder])
  useEffect(() => onReminderDetailOpened(reload), [reload])
  return { view, loading, reload }
}
