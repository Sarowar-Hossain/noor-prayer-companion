import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { ReminderPreview } from '@/components/reminder/ReminderPreview'
import type { ReminderTab } from '@/components/reminder/types'
import { useClockMs } from '@/hooks/use-clock-ms'
import { useReminderText } from '@/hooks/use-reminder-text'
import { useReminderView } from '@/hooks/use-reminder-view'
import { describeReason, formatClockTime } from '@/lib/reminder'
import { fill } from '@/lib/reminder-i18n'
import { isNativeApp, openTaskbarSettings, reminderAction, type ReminderAction, type ReminderMonitor, type ReminderStatus } from '@/services/native'
import type { TaskbarReminderSettings } from '@/types/settings'

export function StatusPanel({ reminder, status, monitors, onNavigate }: {
  reminder: TaskbarReminderSettings
  status: ReminderStatus | null
  monitors: ReminderMonitor[]
  onNavigate: (tab: ReminderTab) => void
}) {
  const { t, language } = useReminderText()
  const { view } = useReminderView()
  const [error, setError] = useState<string | null>(null)
  const native = isNativeApp()
  const clock = useClockMs(15_000)
  const nowSeconds = Math.floor(clock / 1000)
  const snoozed = reminder.snoozedUntil > nowSeconds || status?.hiddenReason === 'snoozed'
  const run = (action: ReminderAction) => { setError(null); reminderAction(action).catch((e: unknown) => setError(e instanceof Error ? e.message : t.cardActionFailed)) }
  const reason = status && !status.visible && reminder.shown ? describeReason(t, status.hiddenReason) : null
  const names = (status?.shownOn ?? []).map(id => monitors.find(monitor => monitor.id === id)?.label ?? id)
  const summary = !reminder.shown
    ? t.why_turnedOff
    : status ? (status.visible ? `${t.statusShowing}${names.length > 1 ? ` (${names.join(', ')})` : ''}` : snoozed ? fill(t.snoozedUntil, { time: formatClockTime(reminder.snoozedUntil, language) }) : reason?.why ?? '')
      : t.statusNativeOnly
  return <div className="reminder-panel">
    <ReminderPreview view={view} paused={reminder.paused} />
    <div className="setting-row"><div><strong>{t.showOnTaskbar}</strong><small role="status">{summary}</small></div>
      <Switch aria-label={t.showOnTaskbarAria} checked={reminder.shown} disabled={!native} onCheckedChange={shown => run(shown ? 'show' : 'hide')} /></div>
    <div className="reminder-quick-actions">
      <Button variant="outline" disabled={!native} onClick={() => run('next')}>{t.showNextMessage}</Button>
      {snoozed
        ? <Button variant="outline" disabled={!native} onClick={() => run('resume')}>{t.resumeNow}</Button>
        : <>
          <Button variant="outline" disabled={!native || !reminder.shown} onClick={() => run('snoozeHour')}>{t.hideHour}</Button>
          <Button variant="outline" disabled={!native || !reminder.shown} onClick={() => run('snoozeToday')}>{t.hideToday}</Button>
        </>}
    </div>
    {error && <p className="form-note" role="alert">{error}</p>}
    {reason && !snoozed && <section className="reminder-guidance" aria-labelledby="reminder-guidance-title">
      <h3 id="reminder-guidance-title">{t.whyHiddenHeading}</h3>
      <p>{reason.why}</p>
      {reason.fix && <><h4>{t.fixHeading}</h4><p>{reason.fix}</p></>}
      <div className="reminder-quick-actions">
        {['noRoom', 'notMeasurable', 'autoHide', 'verticalTaskbar'].includes(status?.hiddenReason ?? '') && <Button variant="outline" onClick={() => { void openTaskbarSettings() }}>{t.openTaskbarSettings}</Button>}
        {['noRoom', 'notMeasurable', 'noTaskbar'].includes(status?.hiddenReason ?? '') && <Button variant="outline" onClick={() => onNavigate('screens')}>{monitors.length > 1 ? t.showOnAnotherScreen : t.openScreensTab}</Button>}
      </div>
    </section>}
  </div>
}
