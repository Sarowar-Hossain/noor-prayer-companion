import { useEffect, useRef, useState } from 'react'
import { useSettings } from '@/context/settingsStore'
import { useReminderCatalog } from '@/hooks/use-reminder-catalog'
import { currentVerse, isExcerpt, referenceBn } from '@/lib/reminder'
import { openArabicSource, openDashboard, openVerseSource, reminderAction } from '@/services/native'

/** Small card opened by clicking the taskbar reminder. Bengali UI, as in the prototype. */
export function ReminderDetailWindow() {
  const { settings } = useSettings()
  const { catalog, loading } = useReminderCatalog()
  const [error, setError] = useState<string | null>(null)
  const headingRef = useRef<HTMLElement>(null)

  useEffect(() => {
    document.documentElement.classList.add('reminder-route-root')
    document.body.classList.add('reminder-route-body')
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') void reminderAction('closeDetail') }
    document.addEventListener('keydown', close)
    headingRef.current?.focus()
    return () => {
      document.removeEventListener('keydown', close)
      document.documentElement.classList.remove('reminder-route-root')
      document.body.classList.remove('reminder-route-body')
    }
  }, [])

  const reminder = settings.taskbarReminder
  const verse = catalog ? currentVerse(catalog, reminder) : null

  if (!verse || !catalog) {
    return <main className="reminder-card" aria-label="নূর — বাণীর বিস্তারিত">
      <p className="reminder-note">{loading ? 'লোড হচ্ছে…' : 'বাণীর তথ্য পাওয়া যায়নি।'}</p>
    </main>
  }

  const excerpt = isExcerpt(verse)
  const run = (action: () => Promise<void>) => { setError(null); action().catch((e: unknown) => setError(e instanceof Error ? e.message : 'কাজটি শেষ করা যায়নি।')) }

  return <main className="reminder-card" aria-label="নূর — বাণীর বিস্তারিত">
    <header className="reminder-card-head">
      <strong ref={headingRef} tabIndex={-1}>✦ নূর</strong>
      <button type="button" className="reminder-close" aria-label="বন্ধ করুন" onClick={() => run(() => reminderAction('closeDetail'))}>×</button>
    </header>
    <p className="reminder-ref">{referenceBn(verse)}</p>
    <p className="reminder-arabic" lang="ar" dir="rtl">{verse.arabicExcerpt ?? verse.arabicFull}</p>
    {verse.meaningBn
      ? <p className="reminder-meaning">“{verse.meaningBn}”</p>
      : <p className="reminder-note reminder-meaning-missing">এই সংস্করণে বাংলা অর্থ যুক্ত করা হয়নি। যাচাই করা ও ব্যবহারের অনুমতি থাকা অনুবাদ পাওয়া গেলেই যুক্ত হবে।</p>}
    <p className="reminder-explain">
      {excerpt ? 'এখানে আয়াতের একটি অংশ দেখানো হয়েছে। সম্পূর্ণ আয়াত ও অনুবাদ উৎসে পড়ুন। ' : 'সম্পূর্ণ আয়াত এখানে দেখানো হয়েছে। অনুবাদ ও ব্যাখ্যা উৎসে পড়ুন। '}
      আরবি পাঠ: <button type="button" className="reminder-link" onClick={() => run(openArabicSource)}>Tanzil Project (tanzil.net)</button>, Uthmani v1.1।
    </p>
    {error && <p className="reminder-error" role="alert">{error}</p>}
    <div className="reminder-actions">
      <button type="button" className="reminder-primary" onClick={() => run(() => reminderAction('next'))}>পরের বাণী →</button>
      <button type="button" onClick={() => run(() => openVerseSource(verse.id))}>পূর্ণ আয়াত ↗</button>
      <button type="button" aria-pressed={reminder.paused} onClick={() => run(() => reminderAction('togglePause'))}>{reminder.paused ? 'আবার চালাও' : 'বিরতি'}</button>
      <button type="button" aria-label="সেটিংস" onClick={() => run(async () => { await openDashboard('/appearance'); await reminderAction('closeDetail') })}>⚙</button>
    </div>
  </main>
}
