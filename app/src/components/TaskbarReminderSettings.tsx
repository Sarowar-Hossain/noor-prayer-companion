import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useSettings } from '@/context/settingsStore'
import { useReminderCatalog } from '@/hooks/use-reminder-catalog'
import { currentVerse, referenceBn, shownText } from '@/lib/reminder'
import { isNativeApp, loadReminderStatus, reminderAction, type ReminderStatus } from '@/services/native'
import { taskbarReminderIntervals, type TaskbarReminderSettings as ReminderSettings } from '@/types/settings'

const intervalLabels: Record<ReminderSettings['intervalMinutes'], string> = {
  0: 'Manual only',
  30: 'Every 30 minutes',
  60: 'Every hour',
  120: 'Every 2 hours',
}

const hiddenReasons: Record<string, string> = {
  starting: 'Starting…',
  turnedOff: 'Turned off.',
  noTaskbar: 'The Windows taskbar was not found.',
  autoHide: 'Hidden because the taskbar is set to auto-hide.',
  fullscreenApp: 'Hidden while a full-screen app is in front.',
  verticalTaskbar: 'Hidden because the taskbar is not at the top or bottom of the screen.',
  notMeasurable: 'Hidden because the free space on the taskbar could not be measured safely.',
  noRoom: 'Hidden because taskbar icons are aligned to the left or there is too little free space.',
}

export function TaskbarReminderSettings() {
  const { settings, updateSettings } = useSettings()
  const { catalog } = useReminderCatalog()
  const [status, setStatus] = useState<ReminderStatus | null>(null)
  const reminder = settings.taskbarReminder
  const patch = (change: Partial<ReminderSettings>) =>
    updateSettings(current => ({ ...current, taskbarReminder: { ...current.taskbarReminder, ...change } }))

  useEffect(() => {
    if (!isNativeApp()) return
    let active = true
    const refresh = () => { loadReminderStatus().then(next => { if (active) setStatus(next) }).catch(() => {}) }
    refresh()
    const timer = window.setInterval(refresh, 2000)
    return () => { active = false; window.clearInterval(timer) }
  }, [reminder.shown])

  const verse = catalog ? currentVerse(catalog, reminder) : null
  const shown = verse ? shownText(verse, reminder.language) : null
  const needsMeaning = reminder.language === 'bn' && verse && !verse.meaningBn

  return <section className="panel settings-panel reminder-settings" aria-labelledby="reminder-settings-title">
    <div className="panel-heading"><div><p className="eyebrow">TASKBAR</p><h2 id="reminder-settings-title">Taskbar reminder</h2></div></div>
    <p className="reminder-settings-intro">A short, verified Quran excerpt shown directly on the Windows taskbar, with no card or background behind it. Click it for details.</p>
    {verse && shown && <div className="reminder-preview" aria-label="Preview of the taskbar reminder">
      <span className="reminder-preview-mark" aria-hidden="true">✦</span>
      <span className="reminder-preview-copy">
        <span className="reminder-preview-text" dir={shown.rtl ? 'rtl' : 'auto'} lang={shown.rtl ? 'ar' : 'bn'}>{shown.text}</span>
        <span className="reminder-preview-ref">{reminder.paused ? '⏸ বিরতি · ' : ''}{referenceBn(verse)}</span>
      </span>
    </div>}
    <div className="setting-row"><div><strong>Show on taskbar</strong><small>{status ? (status.visible ? 'Showing now.' : hiddenReasons[status.hiddenReason ?? ''] ?? 'Not showing.') : 'Appears at the left of the Windows taskbar in the native app.'}</small></div><Switch aria-label="Show reminder on taskbar" checked={reminder.shown} onCheckedChange={shown => patch({ shown })} /></div>
    <div className="setting-row"><div><strong>Language</strong><small>{needsMeaning ? 'No licence-cleared Bengali meaning is bundled yet, so the verified Arabic text is shown.' : 'Bengali meaning or the original Arabic'}</small></div>
      <div className="segmented" role="group" aria-label="Reminder language">
        <button type="button" aria-pressed={reminder.language === 'bn'} onClick={() => patch({ language: 'bn' })}>বাংলা</button>
        <button type="button" aria-pressed={reminder.language === 'ar'} onClick={() => patch({ language: 'ar' })}>العربية</button>
      </div></div>
    <div className="setting-row"><label htmlFor="reminder-interval"><strong>Change</strong><small>Never scrolls or animates; the text only swaps</small></label>
      <select id="reminder-interval" className="reminder-select" value={reminder.intervalMinutes} onChange={event => patch({ intervalMinutes: Number(event.target.value) as ReminderSettings['intervalMinutes'] })}>
        {taskbarReminderIntervals.map(value => <option key={value} value={value}>{intervalLabels[value]}</option>)}
      </select></div>
    <div className="setting-row"><div><strong>Pause changes</strong><small>Keep the current verse until you resume</small></div><Switch aria-label="Pause reminder changes" checked={reminder.paused} onCheckedChange={paused => patch({ paused })} /></div>
    <div className="setting-row"><div><strong>Next verse</strong><small>{catalog ? `${catalog.verses.length} verified verses, text from ${catalog.arabicSource.name}` : 'Available in the native Windows app'}</small></div>
      <Button variant="outline" disabled={!isNativeApp()} onClick={() => { void reminderAction('next') }}>Show next</Button></div>
  </section>
}
