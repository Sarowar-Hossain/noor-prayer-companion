import type { PatchReminder } from '@/components/reminder/types'
import { useReminderText } from '@/hooks/use-reminder-text'
import { cleanLine, referenceFor } from '@/lib/reminder'
import { fill } from '@/lib/reminder-i18n'
import { isNativeApp, type ReminderCatalog, type ReminderMonitor, type ReminderStatus } from '@/services/native'
import type { TaskbarReminderSettings } from '@/types/settings'

export function ScreensPanel({ reminder, monitors, status, catalog, patch }: {
  reminder: TaskbarReminderSettings
  monitors: ReminderMonitor[]
  status: ReminderStatus | null
  catalog: ReminderCatalog | null
  patch: PatchReminder
}) {
  const { t, language } = useReminderText()
  const choice = reminder.monitor
  const names = (status?.shownOn ?? []).map(id => monitors.find(monitor => monitor.id === id)?.label ?? id)
  const where = names.length ? ` ${fill(t.screenShowingOn, { names: names.join(', ') })}` : ''
  const help = choice === 'all' ? t.screenHelpAll : choice === 'primary' ? t.screenHelpPrimary : t.screenHelpChosen
  const known = choice === 'all' || choice === 'primary' || monitors.some(monitor => monitor.id === choice)
  const withScreens = reminder.items.some(item => item.screen)
  const monitorLabel = (monitor: ReminderMonitor) => `${monitor.label} · ${monitor.width}×${monitor.height}${monitor.hasTaskbar ? '' : ` · ${t.screenNoTaskbar}`}`
  const itemName = (id: string) => {
    const item = reminder.items.find(entry => entry.id === id)
    if (!item) return id
    if (item.kind === 'prayer') return t.prayerTitle
    if (item.kind === 'verse') {
      const verse = catalog?.verses.find(entry => entry.id === item.id)
      return verse ? referenceFor(verse, language) : item.id
    }
    return cleanLine(item.text)
  }
  return <div className="reminder-panel">
    {isNativeApp() && <div className="setting-row"><label htmlFor="reminder-monitor"><strong>{t.whichScreen}</strong><small>{help}{where}</small></label>
      <select id="reminder-monitor" className="reminder-select" value={choice} onChange={event => patch({ monitor: event.target.value })}>
        <option value="all">{t.screenAllOption}{monitors.length > 1 ? ` (${monitors.filter(monitor => monitor.hasTaskbar).length})` : ''}</option>
        <option value="primary">{t.screenPrimaryOption}</option>
        {monitors.map(monitor => <option key={monitor.id} value={monitor.id} disabled={!monitor.hasTaskbar && monitor.id !== choice}>{monitorLabel(monitor)}</option>)}
        {!known && <option value={choice}>{t.screenUnplugged}</option>}
      </select></div>}
    <h3 className="reminder-subheading">{t.perMessageHeading}</h3>
    <p className="reminder-settings-intro">{t.perMessageHelp}</p>
    {monitors.length < 2 && !withScreens
      ? <p className="form-note" role="status">{t.perMessageNone}</p>
      : <ul className="reminder-screen-list">
        {reminder.items.map((item, index) => <li key={item.id}>
          <span className="reminder-screen-name" dir="auto">{itemName(item.id)}</span>
          <select className="reminder-select" aria-label={fill(t.perMessageSelectAria, { n: index + 1 })} value={item.screen}
            onChange={event => patch({ items: reminder.items.map(entry => entry.id === item.id ? { ...entry, screen: event.target.value } : entry) })}>
            <option value="">{t.screenAllShort}</option>
            {monitors.map(monitor => <option key={monitor.id} value={monitor.id}>{monitor.label}{monitor.primary ? ` (${t.screenMain})` : ''}</option>)}
            {item.screen && !monitors.some(monitor => monitor.id === item.screen) && <option value={item.screen}>{t.screenUnplugged}</option>}
          </select>
        </li>)}
      </ul>}
  </div>
}
