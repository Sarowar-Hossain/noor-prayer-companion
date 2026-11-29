import { useMemo } from 'react'
import { useSettings } from '@/context/settingsStore'
import { reminderText, type ReminderLanguage, type ReminderText } from '@/lib/reminder-i18n'

/** Strings for every Taskbar Reminder surface, in the language chosen on the reminder page. */
export function useReminderText(): { t: ReminderText; language: ReminderLanguage } {
  const { settings } = useSettings()
  const language = settings.taskbarReminder.uiLanguage
  return useMemo(() => ({ t: reminderText(language), language }), [language])
}
