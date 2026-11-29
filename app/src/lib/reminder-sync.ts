// Pure logic for syncing the taskbar message list with the Noor server.
//
// What is synced: which messages are in the list (custom messages with their text,
// library items, bundled verses that exist in the server library), their order,
// enabled/favourite flags, and the rotation options. What stays on this PC: which
// screen a message is tied to, the current message, pause/hide/snooze.
//
// Merging is three-way per message: `base` is what both sides agreed on last time.
// A side that did not change a message takes the other side's version; when both
// changed it, this PC wins. On the very first sync of a PC whose account already has
// a list, the account's list wins and only this PC's own messages are added to it.
import type { ReminderItem, TaskbarReminderSettings } from '@/types/settings'
import { prayerItemId } from '@/types/settings'

export type EntryKind = 'custom' | 'library' | 'verse'

/** One synced message, keyed by its server id. */
export type Entry = { key: string; kind: EntryKind; text: string; favorite: boolean; enabled: boolean; position: number }

export type PrayerDoc = { present: boolean; enabled: boolean; favorite: boolean; position: number }

/** The `taskbarReminder` settings document on the server. */
export type ReminderDoc = {
  schema: 1
  intervalMinutes: TaskbarReminderSettings['intervalMinutes']
  shuffle: boolean
  favoritesOnly: boolean
  uiLanguage: TaskbarReminderSettings['uiLanguage']
  schedule: TaskbarReminderSettings['schedule']
  prayer: PrayerDoc
}

export type LibraryItem = {
  id: string
  type: 'ayah' | 'hadith' | 'dua' | 'dhikr' | 'quote'
  verification: string
  reference: string
  ref: Record<string, unknown>
  originalText: string
  originalLang: string
  attribution: string
}

export type LibraryTranslation = { id: string; itemId: string; lang: string; text: string; verification: string }

export type RemoteState = {
  states: Record<string, { favorite: boolean; inRotation: boolean; position: number; version: number }>
  customs: Record<string, { text: string; lang: string; version: number }>
  doc: { data: ReminderDoc; version: number } | null
}

export type SyncCache = {
  cursor: number
  library: Record<string, LibraryItem>
  translations: Record<string, LibraryTranslation>
  remote: RemoteState
  base: { entries: Entry[]; doc: ReminderDoc | null } | null
}

export const emptyCache = (): SyncCache => ({ cursor: 0, library: {}, translations: {}, remote: { states: {}, customs: {}, doc: null }, base: null })

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SCRIPTURE = new Set(['ayah', 'hadith'])

// ---------------------------------------------------------------- pull

type Change = { table: string; version: number; deleted: boolean; row: Record<string, unknown> }

/** Folds a page of pulled changes into the cache (returns a new cache). */
export function applyPull(cache: SyncCache, changes: Change[], next: number, userId: string): SyncCache {
  const out: SyncCache = {
    ...cache,
    library: { ...cache.library },
    translations: { ...cache.translations },
    remote: { states: { ...cache.remote.states }, customs: { ...cache.remote.customs }, doc: cache.remote.doc },
    cursor: Math.max(cache.cursor, next),
  }
  for (const change of changes) {
    const row = change.row
    switch (change.table) {
      case 'content_items': {
        const id = String(row.id)
        if (change.deleted) { delete out.library[id]; delete out.remote.customs[id]; break }
        if (row.ownerUserId === userId) {
          out.remote.customs[id] = { text: String(row.originalText), lang: String(row.originalLang ?? 'und'), version: change.version }
        } else if (row.ownerUserId === null || row.ownerUserId === undefined) {
          out.library[id] = {
            id, type: row.type as LibraryItem['type'], verification: String(row.verification), reference: String(row.reference ?? ''), ref: (row.ref ?? {}) as Record<string, unknown>,
            originalText: String(row.originalText), originalLang: String(row.originalLang), attribution: String(row.attribution ?? ''),
          }
        }
        break
      }
      case 'content_translations': {
        const id = String(row.id)
        if (change.deleted) { delete out.translations[id]; break }
        out.translations[id] = { id, itemId: String(row.itemId), lang: String(row.lang), text: String(row.text), verification: String(row.verification) }
        break
      }
      case 'user_item_states': {
        const id = String(row.itemId)
        if (change.deleted) { delete out.remote.states[id]; break }
        out.remote.states[id] = { favorite: Boolean(row.favorite), inRotation: Boolean(row.inRotation), position: Number(row.position ?? 0), version: change.version }
        break
      }
      case 'user_settings': {
        if (row.namespace !== 'taskbarReminder') break
        out.remote.doc = change.deleted ? null : { data: row.data as ReminderDoc, version: change.version }
        break
      }
    }
  }
  return out
}

// ---------------------------------------------------------------- mapping

/** Bundled verse id ("94-5") for a library ayah, if the app bundles that verse. */
export function verseIdFor(item: LibraryItem, bundled: ReadonlySet<string>): string | null {
  if (item.type !== 'ayah') return null
  const id = `${Number(item.ref.surah)}-${Number(item.ref.ayah)}`
  return bundled.has(id) ? id : null
}

export function verseIndex(cache: SyncCache, bundled: ReadonlySet<string>) {
  const toServer = new Map<string, string>()
  const toVerse = new Map<string, string>()
  for (const item of Object.values(cache.library)) {
    const verse = verseIdFor(item, bundled)
    if (verse) { toServer.set(verse, item.id); toVerse.set(item.id, verse) }
  }
  return { toServer, toVerse }
}

/**
 * What a library item shows on the taskbar line: the translation in the interface
 * language when there is one (for ayat and hadith only a verified translation),
 * otherwise the original text. The small line is the reference or the attribution.
 */
export function libraryDisplay(item: LibraryItem, translations: readonly LibraryTranslation[], uiLanguage: string): { text: string; label: string } {
  const translation = translations.find(t => t.itemId === item.id && t.lang === uiLanguage && (!SCRIPTURE.has(item.type) || t.verification === 'verified'))
  const label = item.reference || (item.attribution ? `— ${item.attribution}` : '')
  return { text: oneLine(translation?.text ?? item.originalText), label: oneLine(label).slice(0, 120) }
}

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim()

export function docFromLocal(reminder: TaskbarReminderSettings): ReminderDoc {
  const index = reminder.items.findIndex(item => item.kind === 'prayer')
  const prayer = index >= 0 ? reminder.items[index] : null
  return {
    schema: 1, intervalMinutes: reminder.intervalMinutes, shuffle: reminder.shuffle, favoritesOnly: reminder.favoritesOnly,
    uiLanguage: reminder.uiLanguage, schedule: reminder.schedule,
    prayer: { present: Boolean(prayer), enabled: prayer?.enabled ?? true, favorite: prayer?.favorite ?? false, position: Math.max(index, 0) },
  }
}

export function localEntries(items: readonly ReminderItem[], toServer: ReadonlyMap<string, string>): Entry[] {
  const entries: Entry[] = []
  // Positions count synced messages only, so the prayer line and PC-only items do not shift them.
  items.forEach(item => {
    const base = { favorite: item.favorite, enabled: item.enabled, position: entries.length }
    if (item.kind === 'custom' && UUID_RE.test(item.id)) entries.push({ key: item.id, kind: 'custom', text: item.text, ...base })
    else if (item.kind === 'library' && UUID_RE.test(item.id)) entries.push({ key: item.id, kind: 'library', text: '', ...base })
    else if (item.kind === 'verse' && toServer.has(item.id)) entries.push({ key: toServer.get(item.id)!, kind: 'verse', text: '', ...base })
  })
  return entries
}

export function remoteEntries(cache: SyncCache, toVerse: ReadonlyMap<string, string>): Entry[] {
  const entries: Entry[] = []
  for (const [key, state] of Object.entries(cache.remote.states)) {
    const base = { key, favorite: state.favorite, enabled: state.inRotation, position: state.position }
    const custom = cache.remote.customs[key]
    if (custom) entries.push({ ...base, kind: 'custom', text: custom.text })
    else if (toVerse.has(key)) entries.push({ ...base, kind: 'verse', text: '' })
    else if (cache.library[key]) entries.push({ ...base, kind: 'library', text: '' })
    // A state for an item this PC cannot show (not yet pulled, unpublished): ignored.
  }
  return entries.sort((a, b) => a.position - b.position)
}

// ---------------------------------------------------------------- merge

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const comparable = (entry: Entry | undefined) => entry && { kind: entry.kind, text: entry.text, favorite: entry.favorite, enabled: entry.enabled, position: entry.position }

export function mergeEntries(base: Entry[] | null, local: Entry[], remote: Entry[]): Entry[] {
  if (base === null && remote.length > 0) {
    // First sync of this PC into an existing account: the account's list wins; this PC's own messages are added after it.
    const keys = new Set(remote.map(e => e.key))
    const extra = local.filter(e => e.kind === 'custom' && !keys.has(e.key))
    return renumber([...remote, ...extra.map((e, i) => ({ ...e, position: remote.length + i }))])
  }
  const b = new Map((base ?? []).map(e => [e.key, e]))
  const l = new Map(local.map(e => [e.key, e]))
  const r = new Map(remote.map(e => [e.key, e]))
  const result: Entry[] = []
  for (const key of new Set([...l.keys(), ...r.keys(), ...b.keys()])) {
    const [be, le, re] = [b.get(key), l.get(key), r.get(key)]
    const pick = same(comparable(le), comparable(be)) ? re : same(comparable(re), comparable(be)) ? le : le ?? re
    if (pick) result.push(pick)
  }
  return renumber(result.sort((x, y) => x.position - y.position || x.key.localeCompare(y.key)))
}

function renumber(entries: Entry[]): Entry[] {
  return entries.map((entry, position) => ({ ...entry, position }))
}

export function mergeDoc(base: ReminderDoc | null, local: ReminderDoc, remote: ReminderDoc | null): ReminderDoc {
  if (!remote) return local
  if (base === null) return remote
  if (same(local, base)) return remote
  return local
}

// ---------------------------------------------------------------- results

/** The local list rebuilt from merged entries; screens and items the server does not know are kept. */
export function buildLocalItems(
  current: readonly ReminderItem[], merged: Entry[], doc: ReminderDoc, cache: SyncCache, toVerse: ReadonlyMap<string, string>, toServer: ReadonlyMap<string, string>,
): ReminderItem[] {
  const translations = Object.values(cache.translations)
  const byId = new Map(current.map(item => [item.id, item]))
  const synced: ReminderItem[] = []
  for (const entry of merged) {
    const flags = { enabled: entry.enabled, favorite: entry.favorite }
    if (entry.kind === 'custom') {
      synced.push({ id: entry.key, kind: 'custom', text: entry.text, label: byId.get(entry.key)?.label ?? '', screen: byId.get(entry.key)?.screen ?? '', ...flags })
    } else if (entry.kind === 'verse') {
      const id = toVerse.get(entry.key)!
      synced.push({ id, kind: 'verse', text: '', label: '', screen: byId.get(id)?.screen ?? '', ...flags })
    } else {
      const library = cache.library[entry.key]
      if (!library) continue
      const shown = libraryDisplay(library, translations, doc.uiLanguage)
      synced.push({ id: entry.key, kind: 'library', text: shown.text, label: shown.label, screen: byId.get(entry.key)?.screen ?? '', ...flags })
    }
  }
  // Items the server cannot hold (verses missing from the server library, old-style ids) keep their place.
  const knownLocal = new Set(synced.map(item => item.id))
  const result = [...synced]
  current.forEach((item, index) => {
    if (item.kind === 'prayer' || knownLocal.has(item.id)) return
    const syncable = (item.kind === 'custom' || item.kind === 'library') ? UUID_RE.test(item.id) : item.kind === 'verse' ? toServer.has(item.id) : false
    if (!syncable) result.splice(Math.min(index, result.length), 0, item)
  })
  if (doc.prayer.present) {
    const prayer = current.find(item => item.kind === 'prayer')
    result.splice(Math.min(doc.prayer.position, result.length), 0, { id: prayerItemId, kind: 'prayer', text: '', label: '', enabled: doc.prayer.enabled, favorite: doc.prayer.favorite, screen: prayer?.screen ?? '' })
  }
  return result
}

export type PushChange =
  | { table: 'content_items'; baseVersion: number; row: { id: string; type: 'custom'; originalText: string; originalLang: string; deletedAt?: string } }
  | { table: 'user_item_states'; baseVersion: number; row: { itemId: string; favorite: boolean; hidden: boolean; inRotation: boolean; position: number; deletedAt?: string } }
  | { table: 'user_settings'; baseVersion: number; row: { namespace: 'taskbarReminder'; data: ReminderDoc } }

/** Rows to send so the server matches the merged result. */
export function pushChanges(merged: Entry[], doc: ReminderDoc, cache: SyncCache, now = new Date()): PushChange[] {
  const changes: PushChange[] = []
  const remote = cache.remote
  const keys = new Set(merged.map(e => e.key))
  for (const entry of merged) {
    if (entry.kind === 'custom') {
      const current = remote.customs[entry.key]
      if (!current || current.text !== entry.text) {
        changes.push({ table: 'content_items', baseVersion: current?.version ?? 0, row: { id: entry.key, type: 'custom', originalText: entry.text, originalLang: guessLang(entry.text) } })
      }
    }
    const state = remote.states[entry.key]
    if (!state || state.favorite !== entry.favorite || state.inRotation !== entry.enabled || state.position !== entry.position) {
      changes.push({ table: 'user_item_states', baseVersion: state?.version ?? 0, row: { itemId: entry.key, favorite: entry.favorite, hidden: false, inRotation: entry.enabled, position: entry.position } })
    }
  }
  for (const [key, state] of Object.entries(remote.states)) {
    if (keys.has(key)) continue
    // Removed here: only states for items this PC understands are removed (others may be from a newer app).
    const custom = remote.customs[key]
    if (!custom && !cache.library[key]) continue
    changes.push({ table: 'user_item_states', baseVersion: state.version, row: { itemId: key, favorite: state.favorite, hidden: false, inRotation: state.inRotation, position: state.position, deletedAt: now.toISOString() } })
    if (custom) changes.push({ table: 'content_items', baseVersion: custom.version, row: { id: key, type: 'custom', originalText: custom.text, originalLang: custom.lang, deletedAt: now.toISOString() } })
  }
  if (!remote.doc || !same(remote.doc.data, doc)) {
    changes.push({ table: 'user_settings', baseVersion: remote.doc?.version ?? 0, row: { namespace: 'taskbarReminder', data: doc } })
  }
  return changes
}

/** A rough language tag for a custom message (Bengali, Arabic, else unknown). */
export function guessLang(text: string): string {
  if (/[ঀ-৿]/.test(text)) return 'bn'
  if (/[؀-ۿ]/.test(text)) return 'ar'
  if (/[A-Za-z]/.test(text)) return 'en'
  return 'und'
}

/** Old custom ids ("c-ab12cd34") become UUIDs so the server can store them; returns the renamed list and id map. */
export function migrateCustomIds(items: readonly ReminderItem[], makeId: () => string = () => crypto.randomUUID()): { items: ReminderItem[]; renamed: Map<string, string> } {
  const renamed = new Map<string, string>()
  const next = items.map(item => {
    if (item.kind !== 'custom' || UUID_RE.test(item.id)) return item
    const id = makeId()
    renamed.set(item.id, id)
    return { ...item, id }
  })
  return { items: next, renamed }
}
