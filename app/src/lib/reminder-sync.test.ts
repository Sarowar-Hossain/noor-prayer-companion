import { describe, expect, it } from 'vitest'
import { defaultTaskbarReminder, type ReminderItem, type TaskbarReminderSettings } from '@/types/settings'
import {
  applyPull, buildLocalItems, docFromLocal, emptyCache, libraryDisplay, localEntries, mergeDoc, mergeEntries, migrateCustomIds, pushChanges,
  remoteEntries, verseIndex, type PushChange, type SyncCache,
} from './reminder-sync'

const USER = 'u-1'
const BUNDLED = new Set(['94-5', '94-6', '93-3'])
const AYAH_94_5 = '0198f0c2-0000-7000-8000-000000000945'
const AYAH_94_6 = '0198f0c2-0000-7000-8000-000000000946'
const HADITH = '0198f0c2-0000-7000-8000-00000000aaaa'
const QUOTE = '0198f0c2-0000-7000-8000-00000000bbbb'
const C1 = '0198f0c2-0000-4000-8000-0000000000c1'
const C2 = '0198f0c2-0000-4000-8000-0000000000c2'

const item = (change: Partial<ReminderItem>): ReminderItem => ({ id: C1, kind: 'custom', text: 'x', label: '', enabled: true, favorite: false, screen: '', ...change })
const verse = (id: string, change: Partial<ReminderItem> = {}) => item({ id, kind: 'verse', text: '', ...change })
const prayer = (change: Partial<ReminderItem> = {}) => item({ id: 'prayer-next', kind: 'prayer', text: '', ...change })
const reminder = (items: ReminderItem[], change: Partial<TaskbarReminderSettings> = {}): TaskbarReminderSettings => ({ ...defaultTaskbarReminder, items, ...change })

let version = 100
const libraryRow = (id: string, type: string, surah?: number, ayah?: number, extra: Record<string, unknown> = {}) => ({
  table: 'content_items', version: ++version, deleted: false,
  row: { id, ownerUserId: null, type, verification: 'verified', reference: surah ? `Quran ${surah}:${ayah}` : 'Sahih al-Bukhari 1', ref: surah ? { surah, ayah } : {}, originalText: 'نص', originalLang: 'ar', attribution: '', ...extra },
})

function libraryCache(): SyncCache {
  return applyPull(emptyCache(), [libraryRow(AYAH_94_5, 'ayah', 94, 5), libraryRow(AYAH_94_6, 'ayah', 94, 6), libraryRow(HADITH, 'hadith'), libraryRow(QUOTE, 'quote', undefined, undefined, { reference: '', attribution: 'Ibn al-Qayyim', originalText: 'Patience is beautiful', originalLang: 'en' })], version, USER)
}

/** Plays the server: applies pushed rows to the cache's remote state the way /v1/sync would. */
function serverApplies(cache: SyncCache, changes: PushChange[]): SyncCache {
  const pulled = changes.map(change => {
    version += 1
    if (change.table === 'content_items') return { table: 'content_items', version, deleted: Boolean(change.row.deletedAt), row: { ...change.row, ownerUserId: USER } }
    if (change.table === 'user_item_states') return { table: 'user_item_states', version, deleted: Boolean(change.row.deletedAt), row: change.row }
    return { table: 'user_settings', version, deleted: false, row: change.row }
  })
  return applyPull(cache, pulled, version, USER)
}

/** One full sync round for one PC, as src/services/sync.ts runs it. */
function syncRound(cache: SyncCache, local: TaskbarReminderSettings) {
  const { toServer, toVerse } = verseIndex(cache, BUNDLED)
  const merged = mergeEntries(cache.base?.entries ?? null, localEntries(local.items, toServer), remoteEntries(cache, toVerse))
  const doc = mergeDoc(cache.base?.doc ?? null, docFromLocal(local), cache.remote.doc?.data ?? null)
  const items = buildLocalItems(local.items, merged, doc, cache, toVerse, toServer)
  const changes = pushChanges(merged, doc, cache)
  const after = serverApplies(cache, changes)
  const cacheAfter: SyncCache = { ...after, base: { entries: merged, doc } }
  return { items, changes, cache: cacheAfter, doc }
}

describe('taskbar list sync', () => {
  it('first sync uploads this PC list: custom text, verses by server id, order and options', () => {
    const local = reminder([item({ id: C1, text: 'ধৈর্য ধরো', favorite: true }), prayer(), verse('94-5', { enabled: false }), verse('93-3')], { intervalMinutes: 60, shuffle: true })
    const round = syncRound(libraryCache(), local)
    const custom = round.changes.find(c => c.table === 'content_items')
    expect(custom?.row).toMatchObject({ id: C1, originalText: 'ধৈর্য ধরো', originalLang: 'bn' })
    const states = round.changes.filter(c => c.table === 'user_item_states').map(c => c.row)
    // 93:3 is not in the server library, so it stays on this PC only.
    expect(states).toEqual([
      { itemId: C1, favorite: true, hidden: false, inRotation: true, position: 0 },
      { itemId: AYAH_94_5, favorite: false, hidden: false, inRotation: false, position: 1 },
    ])
    const doc = round.changes.find(c => c.table === 'user_settings')!.row as { data: { intervalMinutes: number; shuffle: boolean; prayer: unknown } }
    expect(doc.data).toMatchObject({ intervalMinutes: 60, shuffle: true, prayer: { present: true, position: 1 } })
    expect(round.items.map(i => i.id)).toEqual([C1, 'prayer-next', '94-5', '93-3'])

    // Nothing changed: the next round sends nothing and keeps the list.
    const again = syncRound(round.cache, reminder(round.items, { intervalMinutes: 60, shuffle: true }))
    expect(again.changes).toEqual([])
    expect(again.items).toEqual(round.items)
  })

  it("a second PC takes the account's list, keeps its own new messages, and both converge", () => {
    const pcA = syncRound(libraryCache(), reminder([item({ id: C1, text: 'A message' }), verse('94-6'), prayer()], { intervalMinutes: 30 }))
    // PC B: fresh install with the default verses and one message of its own.
    let cacheB = libraryCache()
    cacheB = applyPull(cacheB, [], 0, USER)
    cacheB.remote = pcA.cache.remote
    const pcB = syncRound(cacheB, reminder([verse('94-5'), item({ id: C2, text: 'B message' }), prayer()], { intervalMinutes: 240 }))
    expect(pcB.items.map(i => i.id)).toEqual([C1, '94-6', 'prayer-next', C2])
    expect(pcB.doc.intervalMinutes).toBe(30)
    expect(pcB.changes.map(c => c.table)).toEqual(['content_items', 'user_item_states'])

    // PC A pulls B's addition.
    const backToA = { ...pcA.cache, remote: pcB.cache.remote }
    const a2 = syncRound(backToA, reminder(pcA.items, { intervalMinutes: 30 }))
    expect(a2.items.map(i => i.id)).toEqual([C1, '94-6', 'prayer-next', C2])
    expect(a2.changes).toEqual([])
  })

  it('merges edits made on both sides; this PC wins only where both changed the same message', () => {
    const start = syncRound(libraryCache(), reminder([item({ id: C1, text: 'one' }), item({ id: C2, text: 'two' }), verse('94-5'), prayer()]))
    // Remote (another PC): C2 favourited, 94:5 removed.
    let cache = start.cache
    cache = serverApplies(cache, [
      { table: 'user_item_states', baseVersion: 0, row: { itemId: C2, favorite: true, hidden: false, inRotation: true, position: 1 } },
      { table: 'user_item_states', baseVersion: 0, row: { itemId: AYAH_94_5, favorite: false, hidden: false, inRotation: true, position: 2, deletedAt: new Date().toISOString() } },
    ])
    // Here: C1 text edited, C2 disabled (conflicts with the remote favourite: here wins).
    const local = reminder([item({ id: C1, text: 'one (edited)' }), item({ id: C2, text: 'two', enabled: false }), verse('94-5'), prayer()])
    const round = syncRound(cache, local)
    expect(round.items.map(i => [i.id, i.text, i.enabled, i.favorite])).toEqual([
      [C1, 'one (edited)', true, false], [C2, 'two', false, false], ['prayer-next', '', true, false],
    ])
    expect(round.changes.find(c => c.table === 'content_items')?.row).toMatchObject({ id: C1, originalText: 'one (edited)' })
  })

  it('removing a message here deletes it on the server (state and custom text)', () => {
    const start = syncRound(libraryCache(), reminder([item({ id: C1, text: 'bye' }), verse('94-5')]))
    const round = syncRound(start.cache, reminder([verse('94-5')]))
    const deletes = round.changes.filter(c => 'deletedAt' in c.row && c.row.deletedAt)
    expect(deletes.map(c => c.table).sort()).toEqual(['content_items', 'user_item_states'])
    expect(round.cache.remote.customs[C1]).toBeUndefined()
  })

  it('keeps screens, PC-only items and the prayer line in place', () => {
    const local = reminder([item({ id: 'c-legacy', text: 'old id' }), verse('94-5', { screen: 'MON-2' }), prayer({ screen: 'MON-1' }), verse('93-3')])
    const round = syncRound(libraryCache(), local)
    expect(round.items.map(i => [i.id, i.screen])).toEqual([['c-legacy', ''], ['94-5', 'MON-2'], ['prayer-next', 'MON-1'], ['93-3', '']])
  })

  it('shows library items in the interface language only with an allowed translation', () => {
    let cache = libraryCache()
    cache = applyPull(cache, [
      { table: 'content_translations', version: ++version, deleted: false, row: { id: 't1', itemId: HADITH, lang: 'bn', text: 'অযাচাইকৃত', verification: 'unverified' } },
      { table: 'content_translations', version: ++version, deleted: false, row: { id: 't2', itemId: QUOTE, lang: 'bn', text: 'ধৈর্য সুন্দর', verification: 'unverified' } },
    ], version, USER)
    const translations = Object.values(cache.translations)
    expect(libraryDisplay(cache.library[HADITH], translations, 'bn')).toEqual({ text: 'نص', label: 'Sahih al-Bukhari 1' })
    expect(libraryDisplay(cache.library[QUOTE], translations, 'bn')).toEqual({ text: 'ধৈর্য সুন্দর', label: '— Ibn al-Qayyim' })
    expect(libraryDisplay(cache.library[QUOTE], translations, 'en').text).toBe('Patience is beautiful')
    cache = applyPull(cache, [{ table: 'content_translations', version: ++version, deleted: false, row: { id: 't1', itemId: HADITH, lang: 'bn', text: 'যাচাইকৃত', verification: 'verified' } }], version, USER)
    expect(libraryDisplay(cache.library[HADITH], Object.values(cache.translations), 'bn').text).toBe('যাচাইকৃত')
    // Tombstones remove items and translations.
    cache = applyPull(cache, [{ table: 'content_translations', version: ++version, deleted: true, row: { id: 't1' } }, { table: 'content_items', version: ++version, deleted: true, row: { id: QUOTE } }], version, USER)
    expect(cache.translations.t1).toBeUndefined()
    expect(cache.library[QUOTE]).toBeUndefined()
  })

  it('an archived library item disappears from the list', () => {
    const start = syncRound(libraryCache(), reminder([item({ id: QUOTE, kind: 'library', text: 'Patience is beautiful', label: '— Ibn al-Qayyim' })]))
    const archived = applyPull(start.cache, [{ table: 'content_items', version: ++version, deleted: true, row: { id: QUOTE } }], version, USER)
    const round = syncRound(archived, reminder(start.items))
    expect(round.items).toEqual([])
  })

  it('gives old custom ids UUIDs', () => {
    let n = 0
    const { items, renamed } = migrateCustomIds([item({ id: 'c-ab12' }), item({ id: C2 }), verse('94-5')], () => `0198f0c2-0000-4000-8000-00000000000${++n}`)
    expect(items.map(i => i.id)).toEqual(['0198f0c2-0000-4000-8000-000000000001', C2, '94-5'])
    expect([...renamed]).toEqual([['c-ab12', '0198f0c2-0000-4000-8000-000000000001']])
  })
})
