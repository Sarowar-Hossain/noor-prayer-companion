import { Switch } from '@/components/ui/switch'
import type { PatchReminder } from '@/components/reminder/types'
import { useReminderText } from '@/hooks/use-reminder-text'
import { formatMinute, isOvernight, parseMinute } from '@/lib/reminder'
import type { ReminderText } from '@/lib/reminder-i18n'
import { isNativeApp, reminderAction } from '@/services/native'
import { taskbarReminderIntervals, type ReminderSchedule, type TaskbarReminderSettings } from '@/types/settings'

export function RotationPanel({ reminder, patch }: { reminder: TaskbarReminderSettings; patch: PatchReminder }) {
  const { t } = useReminderText()
  const schedule = reminder.schedule
  const patchSchedule = (change: Partial<ReminderSchedule>) => patch({ schedule: { ...schedule, ...change } })
  const toggleDay = (index: number) => patchSchedule({ days: schedule.days.map((on, day) => day === index ? !on : on) })
  const setTime = (key: 'startMinute' | 'endMinute', value: string) => {
    const minute = parseMinute(value)
    if (minute !== null) patchSchedule({ [key]: minute })
  }
  const dictionary = t as unknown as Record<string, string>
  return <div className="reminder-panel">
    <div className="setting-row"><label htmlFor="reminder-interval"><strong>{t.intervalLabel}</strong><small>{t.intervalHelp}</small></label>
      <select id="reminder-interval" className="reminder-select" value={reminder.intervalMinutes} onChange={event => patch({ intervalMinutes: Number(event.target.value) as TaskbarReminderSettings['intervalMinutes'] })}>
        {taskbarReminderIntervals.map(value => <option key={value} value={value}>{dictionary[`interval_${value}`]}</option>)}
      </select></div>
    <div className="setting-row"><div><strong>{t.pauseLabel}</strong><small>{t.pauseHelp}</small></div>
      <Switch aria-label={t.pauseAria} checked={reminder.paused} disabled={!isNativeApp()} onCheckedChange={() => { void reminderAction('togglePause') }} /></div>
    <div className="setting-row"><div><strong>{t.shuffleLabel}</strong><small>{t.shuffleHelp}</small></div>
      <Switch aria-label={t.shuffleLabel} checked={reminder.shuffle} onCheckedChange={shuffle => patch({ shuffle })} /></div>
    <div className="setting-row"><div><strong>{t.favoritesOnlyLabel}</strong><small>{t.favoritesOnlyHelp}</small></div>
      <Switch aria-label={t.favoritesOnlyLabel} checked={reminder.favoritesOnly} onCheckedChange={favoritesOnly => patch({ favoritesOnly })} /></div>
    <div className="setting-row"><div><strong>{t.scheduleLabel}</strong><small>{t.scheduleHelp}</small></div>
      <Switch aria-label={t.scheduleLabel} checked={schedule.enabled} onCheckedChange={enabled => patchSchedule({ enabled })} /></div>
    {schedule.enabled && <ScheduleEditor schedule={schedule} t={t} onToggleDay={toggleDay} onTime={setTime} />}
  </div>
}

function ScheduleEditor({ schedule, t, onToggleDay, onTime }: {
  schedule: ReminderSchedule
  t: ReminderText
  onToggleDay: (index: number) => void
  onTime: (key: 'startMinute' | 'endMinute', value: string) => void
}) {
  return <div className="reminder-schedule">
    <div className="segmented reminder-days" role="group" aria-label={t.scheduleDaysAria}>
      {t.dayNames.map((name, index) => <button key={index} type="button" aria-pressed={schedule.days[index]} onClick={() => onToggleDay(index)}>{name}</button>)}
    </div>
    <div className="reminder-times">
      <label>{t.scheduleFrom}<input type="time" value={formatMinute(schedule.startMinute)} onChange={event => onTime('startMinute', event.target.value)} /></label>
      <label>{t.scheduleTo}<input type="time" value={formatMinute(schedule.endMinute)} onChange={event => onTime('endMinute', event.target.value)} /></label>
    </div>
    {isOvernight(schedule) && <small>{t.scheduleOvernight}</small>}
    {!schedule.days.some(Boolean) && <small className="form-note" role="alert">{t.scheduleNoDays}</small>}
  </div>
}
