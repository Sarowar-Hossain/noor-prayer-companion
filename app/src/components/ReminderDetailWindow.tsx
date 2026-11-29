import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useSettings } from '@/context/settingsStore'
import { useClockMs } from '@/hooks/use-clock-ms'
import { useDetailView } from '@/hooks/use-detail-view'
import { useReminderText } from '@/hooks/use-reminder-text'
import { displayText } from '@/lib/reminder'
import { openArabicSource, openDashboard, openVerseSource, reminderAction, type ReminderAction } from '@/services/native'

/** Small card opened by clicking the taskbar reminder. */
export function ReminderDetailWindow() {
  const { settings } = useSettings()
  const { t, language } = useReminderText()
  const { view, loading } = useDetailView()
  const now = useClockMs(15_000)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const cardRef = useRef<HTMLElement>(null)
  const headingRef = useRef<HTMLElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [shownKey, setShownKey] = useState('')
  const currentKey = `${view?.id ?? ''}|${view?.monitorId ?? ''}`
  if (shownKey !== currentKey) {
    // A different message or taskbar: start from a clean card.
    setShownKey(currentKey)
    setCopied(false)
    setMenuOpen(false)
    setError(null)
  }

  useEffect(() => {
    document.documentElement.classList.add('reminder-route-root')
    document.body.classList.add('reminder-route-body')
    headingRef.current?.focus()
    return () => {
      document.documentElement.classList.remove('reminder-route-root')
      document.body.classList.remove('reminder-route-body')
    }
  }, [])

  useEffect(() => { if (menuOpen) menuRef.current?.querySelector<HTMLElement>('button')?.focus() }, [menuOpen])

  const reminder = settings.taskbarReminder
  const run = (action: () => Promise<void>) => { setError(null); action().catch((e: unknown) => setError(e instanceof Error ? e.message : t.cardActionFailed)) }
  const act = (action: ReminderAction) => run(() => reminderAction(action))

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      if (menuOpen) { setMenuOpen(false); return }
      act('closeDetail')
      return
    }
    if (event.key === 'Tab' && cardRef.current) {
      const controls = Array.from(cardRef.current.querySelectorAll<HTMLElement>('button:not(:disabled)'))
      const first = controls[0]
      const last = controls.at(-1)
      if (event.shiftKey && (document.activeElement === first || document.activeElement === headingRef.current)) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
  }

  if (!view) {
    return <main ref={cardRef} className="reminder-card" aria-label={t.cardAria} onKeyDown={onKeyDown}>
      <p className="reminder-note">{loading ? t.cardLoading : t.cardEmpty}</p>
    </main>
  }

  const text = displayText(view, now, language)
  const verse = view.verse
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(view.reference ? `${text}\n${view.reference}` : text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setError(t.cardActionFailed)
    }
  }

  return <main ref={cardRef} className="reminder-card" aria-label={t.cardAria} onKeyDown={onKeyDown}>
    <header className="reminder-card-head">
      <strong id="reminder-card-heading" ref={headingRef} tabIndex={-1}>✦ Noor</strong>
      <button type="button" className="reminder-close" aria-label={t.cardClose} onClick={() => act('closeDetail')}>×</button>
    </header>
    {view.reference && <p className="reminder-ref">{view.reference}</p>}
    <div className="reminder-card-body">
      {view.kind === 'verse' && verse && <>
        <p className="reminder-arabic" lang="ar" dir="rtl">{verse.arabic}</p>
        {verse.meaningBn
          ? <p className="reminder-meaning">“{verse.meaningBn}”</p>
          : <p className="reminder-note reminder-meaning-missing">{t.cardMeaningMissing}</p>}
      </>}
      {view.kind === 'custom' && <>
        <p className="reminder-custom" dir={view.rtl ? 'rtl' : 'auto'}>{view.text}</p>
        <p className="reminder-note">{t.cardOwnMessage}</p>
      </>}
      {view.kind === 'prayer' && <>
        <p className="reminder-custom">{text}</p>
        <p className="reminder-note">{t.cardPrayerRemaining}</p>
      </>}
    </div>
    {view.kind === 'verse' && verse && <p className="reminder-explain">
      {view.isExcerpt ? t.cardExcerptNote : t.cardWholeNote}
      {t.cardArabicFrom} <button type="button" className="reminder-link" onClick={() => run(openArabicSource)}>Tanzil Project (tanzil.net)</button>, Uthmani v1.1.
    </p>}
    {error && <p className="reminder-error" role="alert">{error}</p>}
    <div className="reminder-actions">
      <button type="button" className="reminder-primary" onClick={() => act('next')}>{t.cardNext} →</button>
      <button type="button" onClick={() => { void copy() }}>{copied ? t.cardCopied : t.cardCopy}</button>
      {view.kind !== 'prayer' && <button type="button" aria-pressed={view.favorite} onClick={() => act('toggleFavorite')}>{view.favorite ? `★ ${t.cardStarred}` : `☆ ${t.cardStar}`}</button>}
      {verse && <button type="button" onClick={() => run(() => openVerseSource(verse.id))}>{t.cardFullAyah}</button>}
      <button type="button" aria-haspopup="menu" aria-expanded={menuOpen} aria-label={t.cardMoreAria} onClick={() => setMenuOpen(open => !open)}>⋯</button>
    </div>
    {menuOpen && <div ref={menuRef} className="reminder-menu" role="menu" onKeyDown={event => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      event.preventDefault()
      const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'))
      const index = items.indexOf(document.activeElement as HTMLElement)
      items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
    }}>
      <button type="button" role="menuitem" onClick={() => act('snoozeHour')}>{t.cardSnooze} {t.cardSnoozeHour}</button>
      <button type="button" role="menuitem" onClick={() => act('snoozeToday')}>{t.cardSnooze} {t.cardSnoozeToday}</button>
      <button type="button" role="menuitem" onClick={() => act('togglePause')}>{reminder.paused ? t.cardResume : t.cardPause}</button>
      <button type="button" role="menuitem" onClick={() => act('disableCurrent')}>{t.cardDontShow}</button>
      <button type="button" role="menuitem" onClick={() => run(async () => { await openDashboard('/reminder'); await reminderAction('closeDetail') })}>{t.cardSettings}</button>
    </div>}
  </main>
}
