import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useSettings } from '@/context/settingsStore'
import { useReminderCatalog } from '@/hooks/use-reminder-catalog'
import { useReminderView } from '@/hooks/use-reminder-view'
import { cleanLine, missingVerses, moveItem, newCustomItem, referenceBn } from '@/lib/reminder'
import { isNativeApp, loadReminderStatus, reminderAction, reminderShow, loadReminderMonitors, type ReminderMonitor, type ReminderStatus, type ReminderVerse } from '@/services/native'
import { reminderItemLimits, taskbarReminderIntervals, type ReminderItem, type TaskbarReminderSettings as ReminderSettings } from '@/types/settings'

const intervalLabels: Record<ReminderSettings['intervalMinutes'], string> = {
  0: 'Manual only',
  30: 'Every 30 minutes',
  60: 'Every hour',
  120: 'Every 2 hours',
}

const hiddenReasons: Record<string, string> = {
  starting: 'Starting…',
  turnedOff: 'Turned off.',
  noItems: 'Nothing to show: every message is switched off or removed.',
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
  const { view } = useReminderView()
  const [status, setStatus] = useState<ReminderStatus | null>(null)
  const [monitors, setMonitors] = useState<ReminderMonitor[]>([])
  const reminder = settings.taskbarReminder
  const items = reminder.items
  const patch = (change: Partial<ReminderSettings>) =>
    updateSettings(current => ({ ...current, taskbarReminder: { ...current.taskbarReminder, ...change } }))
  const setItems = (next: ReminderItem[]) => patch({ items: next })
  const changeItem = (id: string, change: Partial<ReminderItem>) => setItems(items.map(item => item.id === id ? { ...item, ...change } : item))

  useEffect(() => {
    if (!isNativeApp()) return
    let active = true
    const refresh = () => { loadReminderStatus().then(next => { if (active) setStatus(next) }).catch(() => {}) }
    refresh()
    const timer = window.setInterval(refresh, 2000)
    return () => { active = false; window.clearInterval(timer) }
  }, [reminder.shown])

  useEffect(() => {
    if (!isNativeApp()) return
    let active = true
    const refresh = () => { loadReminderMonitors().then(next => { if (active) setMonitors(next) }).catch(() => {}) }
    refresh()
    const timer = window.setInterval(refresh, 5000)
    return () => { active = false; window.clearInterval(timer) }
  }, [])

  const hasVerses = items.some(item => item.kind === 'verse' && item.enabled)
  const missing = catalog ? missingVerses(catalog, items) : []
  const verseFor = (id: string) => catalog?.verses.find(verse => verse.id === id)
  const needsMeaning = reminder.language === 'bn' && hasVerses && catalog !== null && catalog.verses.every(verse => !verse.meaningBn)

  return <section className="panel settings-panel reminder-settings" aria-labelledby="reminder-settings-title">
    <div className="panel-heading"><div><p className="eyebrow">TASKBAR</p><h2 id="reminder-settings-title">Taskbar reminder</h2></div></div>
    <p className="reminder-settings-intro">Short messages shown directly on the Windows taskbar, with no card or background behind them. Mix the bundled verified Quran verses with your own messages and put them in any order. Click the text on the taskbar for details.</p>
    {view && <div className={`reminder-preview${view.reference ? '' : ' is-solo'}`} aria-label="Preview of the taskbar reminder">
      <span className="reminder-preview-mark" aria-hidden="true">✦</span>
      <span className="reminder-preview-copy">
        <span className="reminder-preview-text" dir={view.rtl ? 'rtl' : 'auto'} lang={view.rtl ? 'ar' : undefined}>{view.text}</span>
        {view.reference && <span className="reminder-preview-ref">{reminder.paused ? '⏸ বিরতি · ' : ''}{view.reference}</span>}
      </span>
    </div>}
    <div className="setting-row"><div><strong>Show on taskbar</strong><small>{status ? (status.visible ? 'Showing now.' : hiddenReasons[status.hiddenReason ?? ''] ?? 'Not showing.') : 'Appears at the left of the Windows taskbar in the native app.'}</small></div><Switch aria-label="Show reminder on taskbar" checked={reminder.shown} onCheckedChange={shown => patch({ shown })} /></div>
    {isNativeApp() && <div className="setting-row"><label htmlFor="reminder-monitor"><strong>Which screen</strong><small>{monitorHelp(reminder.monitor, monitors, status)}</small></label>
      <select id="reminder-monitor" className="reminder-select" value={reminder.monitor} onChange={event => patch({ monitor: event.target.value })}>
        <option value="all">All screens{monitors.length > 1 ? ` (${monitors.filter(monitor => monitor.hasTaskbar).length})` : ''}</option>
        <option value="primary">Main screen only</option>
        {monitors.map(monitor => <option key={monitor.id} value={monitor.id} disabled={!monitor.hasTaskbar && monitor.id !== reminder.monitor}>{monitor.label} · {monitor.width}×{monitor.height}{monitor.hasTaskbar ? '' : ' · no taskbar'}</option>)}
        {reminder.monitor !== 'all' && reminder.monitor !== 'primary' && !monitors.some(monitor => monitor.id === reminder.monitor) && <option value={reminder.monitor}>Unplugged screen (using main screen)</option>}
      </select></div>}
    <div className="setting-row"><label htmlFor="reminder-interval"><strong>Change</strong><small>Messages follow your list order, then start over. The text only swaps; nothing scrolls or animates</small></label>
      <select id="reminder-interval" className="reminder-select" value={reminder.intervalMinutes} onChange={event => patch({ intervalMinutes: Number(event.target.value) as ReminderSettings['intervalMinutes'] })}>
        {taskbarReminderIntervals.map(value => <option key={value} value={value}>{intervalLabels[value]}</option>)}
      </select></div>
    <div className="setting-row"><div><strong>Pause changes</strong><small>Keep the current message until you resume</small></div><Switch aria-label="Pause reminder changes" checked={reminder.paused} onCheckedChange={paused => patch({ paused })} /></div>
    <div className="setting-row"><div><strong>Verse language</strong><small>{needsMeaning ? 'Applies to bundled verses only. No licence-cleared Bengali meaning is bundled yet, so the verified Arabic text is shown. Your own messages are always shown exactly as you type them.' : 'Applies to bundled verses only. Your own messages are always shown exactly as you type them.'}</small></div>
      <div className="segmented" role="group" aria-label="Verse language">
        <button type="button" aria-pressed={reminder.language === 'bn'} onClick={() => patch({ language: 'bn' })}>বাংলা</button>
        <button type="button" aria-pressed={reminder.language === 'ar'} onClick={() => patch({ language: 'ar' })}>العربية</button>
      </div></div>

    <div className="reminder-list-head">
      <h3>Your messages</h3>
      <Button variant="outline" disabled={!isNativeApp()} onClick={() => { void reminderAction('next') }}>Show next</Button>
    </div>
    <AddMessage count={items.length} onAdd={(text, label) => {
      const item = newCustomItem(text, label, items)
      if (!item) return false
      setItems([...items, item])
      return true
    }} />
    {items.length === 0 && <p className="form-note" role="status">The list is empty, so nothing will show on the taskbar. Add a message{missing.length > 0 ? ' or restore the bundled verses' : ''}.</p>}
    <ol className="reminder-list" aria-label="Reminder order">
      {items.map((item, index) => {
        const verse = item.kind === 'verse' ? verseFor(item.id) : undefined
        const current = view?.id === item.id
        return <li key={item.id} className={`reminder-item${item.enabled ? '' : ' is-off'}${current ? ' is-current' : ''}`}>
          <span className="reminder-item-number" aria-hidden="true">{index + 1}</span>
          <ItemBody item={item} verse={verse} current={current} onSave={(text, label) => {
            const cleaned = newCustomItem(text, label, [])
            if (!cleaned) return false
            changeItem(item.id, { text: cleaned.text, label: cleaned.label })
            return true
          }} />
          <span className="reminder-item-actions">
            <Switch aria-label={`Include message ${index + 1}`} checked={item.enabled} onCheckedChange={enabled => changeItem(item.id, { enabled })} />
            <button type="button" aria-label={`Move message ${index + 1} up`} disabled={index === 0} onClick={() => setItems(moveItem(items, index, -1))}>↑</button>
            <button type="button" aria-label={`Move message ${index + 1} down`} disabled={index === items.length - 1} onClick={() => setItems(moveItem(items, index, 1))}>↓</button>
            <button type="button" aria-label={`Show message ${index + 1} now`} disabled={!isNativeApp() || !item.enabled} onClick={() => { void reminderShow(item.id) }}>Show</button>
            <button type="button" className="danger" aria-label={`Remove message ${index + 1}`} onClick={() => setItems(items.filter(entry => entry.id !== item.id))}>Remove</button>
          </span>
        </li>
      })}
    </ol>
    {missing.length > 0 && <div className="setting-row"><div><strong>Bundled verses not in your list</strong><small>{missing.length} verified {missing.length === 1 ? 'verse is' : 'verses are'} not in the list right now</small></div>
      <Button variant="outline" onClick={() => setItems([...items, ...missing.map(verse => ({ id: verse.id, kind: 'verse' as const, text: '', label: '', enabled: true }))].slice(0, reminderItemLimits.items))}>Restore bundled verses</Button></div>}
  </section>
}

function monitorHelp(choice: string, monitors: ReminderMonitor[], status: ReminderStatus | null): string {
  const names = (status?.shownOn ?? []).map(id => monitors.find(monitor => monitor.id === id)?.label ?? id)
  const where = names.length ? ` Showing on: ${names.join(', ')}.` : ''
  if (choice === 'all') return `One reminder on every screen that has a taskbar.${where}`
  if (choice === 'primary') return `Only on the main screen's taskbar.${where}`
  return `Only on the chosen screen. If it is unplugged, the main screen is used instead.${where}`
}

function AddMessage({ count, onAdd }: { count: number; onAdd: (text: string, label: string) => boolean }) {
  const [text, setText] = useState('')
  const [label, setLabel] = useState('')
  const [error, setError] = useState<string | null>(null)
  const submit = () => {
    if (!cleanLine(text)) { setError('Type a message first.'); return }
    if (!onAdd(text, label)) { setError(count >= reminderItemLimits.items ? `The list is full (${reminderItemLimits.items} messages).` : `Messages are limited to ${reminderItemLimits.text} characters.`); return }
    setText(''); setLabel(''); setError(null)
  }
  return <form className="reminder-add" onSubmit={event => { event.preventDefault(); submit() }}>
    <label htmlFor="reminder-new-text">Add your own message</label>
    <div className="reminder-add-fields">
      <input id="reminder-new-text" type="text" value={text} maxLength={reminderItemLimits.text} placeholder="Type any quote or reminder, in any language" onChange={event => setText(event.target.value)} />
      <input aria-label="Small line under the message (optional)" type="text" value={label} maxLength={reminderItemLimits.label} placeholder="Optional small line, e.g. — me" onChange={event => setLabel(event.target.value)} />
      <Button type="submit">Add</Button>
    </div>
    <small>{[...text].length}/{reminderItemLimits.text}. With no small line, your message is shown larger on its own. It appears exactly as typed and is never presented as a Quran verse, hadith or scholar's saying. Long text is shortened with “…” on the taskbar.</small>
    {error && <p className="form-note" role="alert">{error}</p>}
  </form>
}

function ItemBody({ item, verse, current, onSave }: { item: ReminderItem; verse: ReminderVerse | undefined; current: boolean; onSave: (text: string, label: string) => boolean }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(item.text)
  const [label, setLabel] = useState(item.label)
  const [error, setError] = useState<string | null>(null)
  if (item.kind === 'verse') {
    return <span className="reminder-item-body">
      <span className="reminder-item-title">{verse ? (verse.arabicExcerpt ?? verse.arabicFull) : item.id}{current && <em> · showing now</em>}</span>
      <small>{verse ? referenceBn(verse) : 'Not in this version of Noor; skipped'} · bundled verse</small>
    </span>
  }
  if (editing) {
    return <form className="reminder-edit" onSubmit={event => { event.preventDefault(); if (onSave(text, label)) { setEditing(false); setError(null) } else setError('Type a message of up to 200 characters.') }}>
      <input aria-label="Message text" type="text" value={text} maxLength={reminderItemLimits.text} onChange={event => setText(event.target.value)} autoFocus />
      <input aria-label="Small line under the message" type="text" value={label} maxLength={reminderItemLimits.label} onChange={event => setLabel(event.target.value)} placeholder="Small line (optional)" />
      <Button type="submit" size="sm">Save</Button>
      <Button type="button" size="sm" variant="outline" onClick={() => { setEditing(false); setText(item.text); setLabel(item.label); setError(null) }}>Cancel</Button>
      {error && <small role="alert">{error}</small>}
    </form>
  }
  return <span className="reminder-item-body">
    <span className="reminder-item-title">{item.text}{current && <em> · showing now</em>}</span>
    <small>{item.label ? `Small line: ${item.label}` : 'No small line, shown larger'} · your message · <button type="button" className="reminder-inline-link" onClick={() => { setText(item.text); setLabel(item.label); setEditing(true) }}>Edit</button></small>
  </span>
}
