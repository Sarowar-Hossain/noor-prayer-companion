import type { TaskbarReminderSettings } from '@/types/settings'

export type ReminderTab = 'status' | 'messages' | 'rotation' | 'screens' | 'help'
export type PatchReminder = (change: Partial<TaskbarReminderSettings>) => void
