import { useState, type DragEvent } from 'react'
import { Button } from '@/components/ui/button'
import { AddMessage } from '@/components/reminder/AddMessage'
import { MessageRow, type DropSide } from '@/components/reminder/MessageRow'
import type { PatchReminder } from '@/components/reminder/types'
import { useReminderCatalog } from '@/hooks/use-reminder-catalog'
import { useReminderText } from '@/hooks/use-reminder-text'
import { useReminderView } from '@/hooks/use-reminder-view'
import { missingVerses, moveItem, newCustomItem, newPrayerItem, reorderItem } from '@/lib/reminder'
import { fill } from '@/lib/reminder-i18n'
import { isNativeApp, reminderAction, reminderShow, type ReminderMonitor } from '@/services/native'
import { prayerItemId, reminderItemLimits, type ReminderItem, type TaskbarReminderSettings } from '@/types/settings'

export function MessagesPanel({ reminder, monitors, patch }: { reminder: TaskbarReminderSettings; monitors: ReminderMonitor[]; patch: PatchReminder }) {
  const { t } = useReminderText()
  const { catalog } = useReminderCatalog()
  const { view } = useReminderView()
  const items = reminder.items
  const [dragging, setDragging] = useState<number | null>(null)
  const [over, setOver] = useState<{ index: number; side: Exclude<DropSide, null> } | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const setItems = (next: ReminderItem[]) => patch({ items: next })
  const changeItem = (id: string, change: Partial<ReminderItem>) => setItems(items.map(item => item.id === id ? { ...item, ...change } : item))
  const missing = catalog ? missingVerses(catalog, items) : []
  const hasPrayer = items.some(item => item.id === prayerItemId)
  const verseFor = (id: string) => catalog?.verses.find(verse => verse.id === id)
  const screenName = (id: string) => id ? (monitors.find(monitor => monitor.id === id)?.label ?? id) : null

  const announce = (to: number) => setAnnouncement(fill(t.movedAnnounce, { n: to + 1, total: items.length }))
  const move = (index: number, delta: -1 | 1) => { setItems(moveItem(items, index, delta)); announce(index + delta) }

  const rowDragOver = (index: number) => (event: DragEvent<HTMLLIElement>) => {
    if (dragging === null) return
    event.preventDefault()
    const box = event.currentTarget.getBoundingClientRect()
    setOver({ index, side: event.clientY < box.top + box.height / 2 ? 'before' : 'after' })
  }
  const rowDrop = (event: DragEvent<HTMLLIElement>) => {
    event.preventDefault()
    if (dragging !== null && over) {
      let target = over.side === 'before' ? over.index : over.index + 1
      if (dragging < target) target -= 1
      if (target !== dragging) { setItems(reorderItem(items, dragging, target)); announce(target) }
    }
    setDragging(null)
    setOver(null)
  }

  return <div className="reminder-panel">
    <p className="reminder-settings-intro">{t.messagesIntro}</p>
    <div className="reminder-list-head">
      <h3>{t.messagesHeading}</h3>
      <div className="reminder-quick-actions">
        {!hasPrayer && <Button variant="outline" onClick={() => { if (items.length < reminderItemLimits.items) setItems([...items, newPrayerItem()]) }}>{t.addPrayer}</Button>}
        <Button variant="outline" disabled={!isNativeApp()} onClick={() => { void reminderAction('next') }}>{t.showNext}</Button>
      </div>
    </div>
    <AddMessage count={items.length} onAdd={(text, label) => {
      const item = newCustomItem(text, label, items)
      if (!item) return false
      setItems([...items, item])
      return true
    }} />
    {items.length === 0 && <p className="form-note" role="status">{missing.length > 0 ? t.emptyListRestore : t.emptyList}</p>}
    <ol className="reminder-list" aria-label={t.messagesHeading}>
      {items.map((item, index) => <MessageRow
        key={item.id}
        item={item}
        index={index}
        total={items.length}
        verse={item.kind === 'verse' ? verseFor(item.id) : undefined}
        current={view?.id === item.id}
        screenLabel={screenName(item.screen)}
        drop={over?.index === index ? over.side : null}
        onChange={change => changeItem(item.id, change)}
        onSave={(text, label) => {
          const cleaned = newCustomItem(text, label, [])
          if (!cleaned) return false
          changeItem(item.id, { text: cleaned.text, label: cleaned.label })
          return true
        }}
        onMove={delta => move(index, delta)}
        onShow={() => { void reminderShow(item.id) }}
        onRemove={() => setItems(items.filter(entry => entry.id !== item.id))}
        onDragStartRow={event => { setDragging(index); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', item.id) }}
        onDragOverRow={rowDragOver(index)}
        onDropRow={rowDrop}
        onDragEndRow={() => { setDragging(null); setOver(null) }}
      />)}
    </ol>
    <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
    {missing.length > 0 && <div className="setting-row"><div><strong>{t.restoreHeading}</strong><small>{missing.length === 1 ? t.restoreOne : fill(t.restoreMany, { count: missing.length })}</small></div>
      <Button variant="outline" onClick={() => setItems([...items, ...missing.map(verse => ({ id: verse.id, kind: 'verse' as const, text: '', label: '', enabled: true, favorite: false, screen: '' }))].slice(0, reminderItemLimits.items))}>{t.restoreButton}</Button></div>}
  </div>
}
