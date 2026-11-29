import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Check, Plus, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useReminderText } from '@/hooks/use-reminder-text'
import { fill } from '@/lib/reminder-i18n'
import { libraryDisplay, verseIdFor, type LibraryItem } from '@/lib/reminder-sync'
import { accountService, OfflineError } from '@/services/account'
import type { ReminderCatalog } from '@/services/native'
import { reminderItemLimits, type TaskbarReminderSettings } from '@/types/settings'
import type { PatchReminder } from './types'

type ApiItem = LibraryItem & {
  translations: { lang: string; text: string; translator: string; verification: string }[]
  source: { title: string; url: string } | null
}

const TYPES = ['ayah', 'hadith', 'dua', 'dhikr', 'quote'] as const

export function LibraryPanel({ reminder, catalog, patch }: { reminder: TaskbarReminderSettings; catalog: ReminderCatalog | null; patch: PatchReminder }) {
  const { t } = useReminderText()
  const typeNames = Object.fromEntries(t.libraryTypes.split(',').map(pair => pair.split(':') as [string, string]))
  const [type, setType] = useState<string>('')
  const [query, setQuery] = useState('')
  const [submitted, setSubmitted] = useState('')
  const [items, setItems] = useState<ApiItem[] | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const bundled = new Set((catalog?.verses ?? []).map(verse => verse.id))

  const fetchPage = useCallback((after: string | null) => {
    const params = new URLSearchParams({ limit: '20' })
    if (type) params.set('type', type)
    if (submitted) params.set('q', submitted)
    if (after) params.set('cursor', after)
    return accountService.api<{ items: ApiItem[]; nextCursor: string | null }>('GET', `/v1/library/items?${params}`)
  }, [type, submitted])
  const failure = useCallback((caught: unknown) => (caught instanceof OfflineError ? t.libraryOffline : caught instanceof Error ? caught.message : String(caught)), [t.libraryOffline])

  // Keeps the previous results on screen until the new ones arrive.
  useEffect(() => {
    let active = true
    fetchPage(null).then(page => {
      if (!active) return
      setError(null); setItems(page.items); setCursor(page.nextCursor)
    }).catch(caught => { if (active) { setError(failure(caught)); setItems([]) } })
    return () => { active = false }
  }, [fetchPage, failure])

  const more = () => {
    if (!cursor) return
    fetchPage(cursor).then(page => { setItems(current => [...(current ?? []), ...page.items]); setCursor(page.nextCursor) }).catch(caught => setError(failure(caught)))
  }

  const search = (event: FormEvent) => { event.preventDefault(); setSubmitted(query.trim()) }

  const inList = (item: ApiItem) => {
    const verse = verseIdFor(item, bundled)
    return reminder.items.some(existing => existing.id === item.id || (verse !== null && existing.kind === 'verse' && existing.id === verse))
  }

  const add = (item: ApiItem) => {
    if (inList(item) || reminder.items.length >= reminderItemLimits.items) return
    const verse = verseIdFor(item, bundled)
    const entry = verse
      ? { id: verse, kind: 'verse' as const, text: '', label: '', enabled: true, favorite: false, screen: '' }
      : (() => {
          const shown = libraryDisplay(item, item.translations.map((tr, index) => ({ id: String(index), itemId: item.id, ...tr })), reminder.uiLanguage)
          return { id: item.id, kind: 'library' as const, text: shown.text.slice(0, reminderItemLimits.libraryText), label: shown.label, enabled: true, favorite: false, screen: '' }
        })()
    patch({ items: [...reminder.items, entry] })
  }

  return <div className="reminder-library">
    <p className="reminder-muted">{t.libraryIntro}</p>
    <form className="reminder-library-search" role="search" onSubmit={search}>
      <div className="segmented" role="group" aria-label={t.librarySearch}>
        <button type="button" aria-pressed={type === ''} onClick={() => setType('')}>{t.libraryAllTypes}</button>
        {TYPES.map(kind => <button key={kind} type="button" aria-pressed={type === kind} onClick={() => setType(kind)}>{typeNames[kind] ?? kind}</button>)}
      </div>
      <input type="search" aria-label={t.librarySearch} placeholder={t.librarySearchPlaceholder} value={query} onChange={event => setQuery(event.target.value)} />
      <Button type="submit" variant="outline" size="sm"><Search aria-hidden="true" /> {t.librarySearch}</Button>
    </form>
    {error && <p className="reminder-muted" role="alert">{error}</p>}
    {items === null ? <p className="reminder-muted" role="status">{t.libraryLoading}</p>
      : items.length === 0 && !error ? <p className="reminder-muted">{t.libraryEmpty}</p>
      : <ul className="reminder-library-list">
        {items.map(item => {
          const already = inList(item)
          const shown = libraryDisplay(item, item.translations.map((tr, index) => ({ id: String(index), itemId: item.id, ...tr })), reminder.uiLanguage)
          return <li key={item.id} className="reminder-library-item">
            <div>
              <p className="reminder-library-original" lang={item.originalLang} dir="auto">{item.originalText}</p>
              {item.translations.map(tr => <p key={tr.lang} className="reminder-library-translation" lang={tr.lang} dir="auto">{tr.text}</p>)}
              <small>{typeNames[item.type] ?? item.type}{item.reference ? ` · ${item.reference}` : ''}{item.attribution ? ` · ${item.attribution}` : ''}{item.verification === 'verified' ? ` · ${t.libraryVerified}` : ''}{item.source ? ` · ${item.source.title}` : ''}</small>
              {!verseIdFor(item, bundled) && <small className="reminder-library-shows">{fill(t.libraryShowsAs, { text: shown.text.length > 80 ? `${shown.text.slice(0, 80)}…` : shown.text })}</small>}
            </div>
            <Button type="button" size="sm" variant={already ? 'ghost' : 'outline'} disabled={already} onClick={() => add(item)}>
              {already ? <><Check aria-hidden="true" /> {t.libraryAdded}</> : <><Plus aria-hidden="true" /> {t.libraryAdd}</>}
            </Button>
          </li>
        })}
      </ul>}
    {cursor && <Button type="button" variant="outline" size="sm" onClick={more}>{t.libraryMore}</Button>}
  </div>
}
