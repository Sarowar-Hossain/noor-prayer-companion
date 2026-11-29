import { useState, type DragEvent } from 'react'
import { Star } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useReminderText } from '@/hooks/use-reminder-text'
import { referenceFor } from '@/lib/reminder'
import { fill, type ReminderLanguage } from '@/lib/reminder-i18n'
import { isNativeApp, type ReminderVerse } from '@/services/native'
import { reminderItemLimits, type ReminderItem } from '@/types/settings'

export type DropSide = 'before' | 'after' | null

type RowProps = {
  item: ReminderItem
  index: number
  total: number
  verse: ReminderVerse | undefined
  current: boolean
  screenLabel: string | null
  drop: DropSide
  onChange: (change: Partial<ReminderItem>) => void
  onSave: (text: string, label: string) => boolean
  onMove: (delta: -1 | 1) => void
  onShow: () => void
  onRemove: () => void
  onDragStartRow: (event: DragEvent<HTMLLIElement>) => void
  onDragOverRow: (event: DragEvent<HTMLLIElement>) => void
  onDropRow: (event: DragEvent<HTMLLIElement>) => void
  onDragEndRow: () => void
}

export function MessageRow({ item, index, total, verse, current, screenLabel, drop, onChange, onSave, onMove, onShow, onRemove, onDragStartRow, onDragOverRow, onDropRow, onDragEndRow }: RowProps) {
  const { t, language } = useReminderText()
  const [armed, setArmed] = useState(false)
  const n = index + 1
  const cls = `reminder-item${item.enabled ? '' : ' is-off'}${current ? ' is-current' : ''}${drop ? ` is-drop-${drop}` : ''}`
  return <li className={cls} draggable={armed} onDragStart={onDragStartRow} onDragOver={onDragOverRow} onDrop={onDropRow} onDragEnd={() => { setArmed(false); onDragEndRow() }}>
    <button type="button" className="reminder-handle" aria-label={fill(t.dragAria, { n })} title={fill(t.dragAria, { n })} onPointerDown={() => setArmed(true)} onPointerUp={() => setArmed(false)}>⠿</button>
    <span className="reminder-item-number" aria-hidden="true">{n}</span>
    <ItemBody item={item} verse={verse} current={current} screenLabel={screenLabel} onSave={onSave} language={language} />
    <span className="reminder-item-actions">
      <button type="button" className={`reminder-star${item.favorite ? ' is-on' : ''}`} aria-pressed={item.favorite} aria-label={fill(item.favorite ? t.unstarAria : t.starAria, { n })} onClick={() => onChange({ favorite: !item.favorite })}><Star aria-hidden="true" fill={item.favorite ? 'currentColor' : 'none'} /></button>
      <Switch aria-label={fill(t.includeAria, { n })} checked={item.enabled} onCheckedChange={enabled => onChange({ enabled })} />
      <button type="button" aria-label={fill(t.moveUpAria, { n })} disabled={index === 0} onClick={() => onMove(-1)}>↑</button>
      <button type="button" aria-label={fill(t.moveDownAria, { n })} disabled={index === total - 1} onClick={() => onMove(1)}>↓</button>
      <button type="button" aria-label={fill(t.showNowAria, { n })} disabled={!isNativeApp() || !item.enabled} onClick={onShow}>{t.showNow}</button>
      <button type="button" className="danger" aria-label={fill(t.removeAria, { n })} onClick={onRemove}>{t.remove}</button>
    </span>
  </li>
}

function ItemBody({ item, verse, current, screenLabel, onSave, language }: {
  item: ReminderItem
  verse: ReminderVerse | undefined
  current: boolean
  screenLabel: string | null
  onSave: (text: string, label: string) => boolean
  language: ReminderLanguage
}) {
  const { t } = useReminderText()
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(item.text)
  const [label, setLabel] = useState(item.label)
  const [error, setError] = useState<string | null>(null)
  const tag = current ? <em> · {t.showingNowTag}</em> : null
  const where = screenLabel ? ` · ${fill(t.screenOnly, { screen: screenLabel })}` : ''
  if (item.kind === 'prayer') {
    return <span className="reminder-item-body">
      <span className="reminder-item-title">{t.prayerTitle}{tag}</span>
      <small>{t.prayerSub}{where}</small>
    </span>
  }
  if (item.kind === 'verse') {
    return <span className="reminder-item-body">
      <span className="reminder-item-title" lang="ar" dir="auto">{verse ? (verse.arabicExcerpt ?? verse.arabicFull) : item.id}{tag}</span>
      <small>{verse ? referenceFor(verse, language) : t.notInThisVersion} · {t.bundledVerse}{where}</small>
    </span>
  }
  if (item.kind === 'library') {
    return <span className="reminder-item-body">
      <span className="reminder-item-title" dir="auto">{item.text}{tag}</span>
      <small>{item.label ? `${item.label} · ` : ''}{t.libraryItem}{where}</small>
    </span>
  }
  if (editing) {
    return <form className="reminder-edit" onSubmit={event => { event.preventDefault(); if (onSave(text, label)) { setEditing(false); setError(null) } else setError(fill(t.editError, { max: reminderItemLimits.text })) }}>
      <input aria-label={t.editTextAria} type="text" value={text} maxLength={reminderItemLimits.text} onChange={event => setText(event.target.value)} autoFocus />
      <input aria-label={t.editLabelAria} type="text" value={label} maxLength={reminderItemLimits.label} onChange={event => setLabel(event.target.value)} placeholder={t.editLabelPlaceholder} />
      <Button type="submit" size="sm">{t.save}</Button>
      <Button type="button" size="sm" variant="outline" onClick={() => { setEditing(false); setText(item.text); setLabel(item.label); setError(null) }}>{t.cancel}</Button>
      {error && <small role="alert">{error}</small>}
    </form>
  }
  return <span className="reminder-item-body">
    <span className="reminder-item-title" dir="auto">{item.text}{tag}</span>
    <small>{item.label ? fill(t.smallLineIs, { text: item.label }) : t.noSmallLine} · {t.yourMessage}{where} · <button type="button" className="reminder-inline-link" onClick={() => { setText(item.text); setLabel(item.label); setEditing(true) }}>{t.edit}</button></small>
  </span>
}
