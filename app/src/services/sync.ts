// Runs taskbar-list sync rounds against the server (logic: src/lib/reminder-sync.ts).
import { accountService, ApiError, OfflineError, SYNC_PREFIX } from '@/services/account'
import { loadReminderCatalog } from '@/services/native'
import {
  applyPull, buildLocalItems, docFromLocal, emptyCache, localEntries, mergeDoc, mergeEntries, migrateCustomIds, pushChanges, remoteEntries, verseIndex,
  type PushChange, type SyncCache,
} from '@/lib/reminder-sync'
import type { AppSettings } from '@/types/settings'

type Pull = { changes: { table: string; version: number; deleted: boolean; row: Record<string, unknown> }[]; next: number; hasMore: boolean }
type PushResult = { applied: { table: string; key: string; version: number }[]; conflicts: unknown[]; rejected: { table: string; key: string; reason: string }[] }

export type SyncStatus = { state: 'idle' | 'syncing' | 'offline' | 'error'; lastSyncedAt: number | null; message?: string }

export function loadCache(userId: string): SyncCache {
  try {
    const raw = localStorage.getItem(SYNC_PREFIX + userId)
    return raw ? { ...emptyCache(), ...(JSON.parse(raw) as SyncCache) } : emptyCache()
  } catch {
    return emptyCache()
  }
}

function saveCache(userId: string, cache: SyncCache) {
  localStorage.setItem(SYNC_PREFIX + userId, JSON.stringify(cache))
}

async function pullAll(cache: SyncCache, userId: string): Promise<SyncCache> {
  let current = cache
  for (let page = 0; page < 100; page += 1) {
    const result = await accountService.api<Pull>('GET', `/v1/sync?since=${current.cursor}&limit=500`)
    current = applyPull(current, result.changes, result.next, userId)
    if (!result.hasMore) break
  }
  return current
}

/** Our own pushed rows, as the server now holds them (it will send them again on the next pull; applying twice is harmless). */
function adoptPushed(cache: SyncCache, pushed: PushChange[], result: PushResult, userId: string): SyncCache {
  const versions = new Map(result.applied.map(a => [`${a.table}:${a.key}`, a.version]))
  const rows = pushed.flatMap(change => {
    const key = change.table === 'content_items' ? change.row.id : change.table === 'user_item_states' ? change.row.itemId : change.row.namespace
    const version = versions.get(`${change.table}:${key}`)
    if (version === undefined) return []
    const deleted = 'deletedAt' in change.row && Boolean(change.row.deletedAt)
    const row = change.table === 'content_items' ? { ...change.row, ownerUserId: userId } : change.row
    return [{ table: change.table, version, deleted, row: row as Record<string, unknown> }]
  })
  return applyPull(cache, rows, cache.cursor, userId)
}

/**
 * One sync round: pull, merge three ways, update this PC's list (only if it did not
 * change meanwhile), push what the server lacks. Returns true when everything is in step.
 */
export async function syncOnce(
  userId: string,
  getSettings: () => AppSettings,
  updateSettings: (recipe: (current: AppSettings) => AppSettings) => void,
): Promise<boolean> {
  const catalog = await loadReminderCatalog().catch(() => null)
  const bundled = new Set((catalog?.verses ?? []).map(verse => verse.id))
  let cache = await pullAll(loadCache(userId), userId)

  const snapshot = getSettings().taskbarReminder
  const { items: migrated, renamed } = migrateCustomIds(snapshot.items)
  const local = { ...snapshot, items: migrated }
  const { toServer, toVerse } = verseIndex(cache, bundled)
  const merged = mergeEntries(cache.base?.entries ?? null, localEntries(local.items, toServer), remoteEntries(cache, toVerse))
  const doc = mergeDoc(cache.base?.doc ?? null, docFromLocal(local), cache.remote.doc?.data ?? null)
  const items = buildLocalItems(local.items, merged, doc, cache, toVerse, toServer)

  const localChanged = JSON.stringify(items) !== JSON.stringify(snapshot.items)
    || doc.intervalMinutes !== snapshot.intervalMinutes || doc.shuffle !== snapshot.shuffle || doc.favoritesOnly !== snapshot.favoritesOnly
    || doc.uiLanguage !== snapshot.uiLanguage || JSON.stringify(doc.schedule) !== JSON.stringify(snapshot.schedule)
  if (localChanged) {
    // The user edited the list while we were talking to the server: leave it; the next round merges it.
    // (React applies the recipe later, so the check happens here on the latest rendered settings, and again inside.)
    if (JSON.stringify(getSettings().taskbarReminder.items) !== JSON.stringify(snapshot.items)) { saveCache(userId, cache); return false }
    updateSettings(current => {
      if (JSON.stringify(current.taskbarReminder.items) !== JSON.stringify(snapshot.items)) return current
      const currentItemId = renamed.get(current.taskbarReminder.currentItemId) ?? current.taskbarReminder.currentItemId
      return {
        ...current,
        taskbarReminder: {
          ...current.taskbarReminder, items, currentItemId,
          intervalMinutes: doc.intervalMinutes, shuffle: doc.shuffle, favoritesOnly: doc.favoritesOnly, uiLanguage: doc.uiLanguage, schedule: doc.schedule,
        },
      }
    })
  }

  const changes = pushChanges(merged, doc, cache)
  let inStep = true
  if (changes.length > 0) {
    const result = await accountService.api<PushResult>('POST', '/v1/sync', { changes })
    cache = adoptPushed(cache, changes, result, userId)
    if (result.conflicts.length > 0) inStep = false
    for (const rejected of result.rejected) console.warn('[noor sync] rejected', rejected)
  }
  cache = { ...cache, base: inStep ? { entries: merged, doc } : cache.base }
  saveCache(userId, cache)
  return inStep
}

export function describeSyncError(error: unknown): SyncStatus {
  if (error instanceof OfflineError) return { state: 'offline', lastSyncedAt: null, message: error.message }
  if (error instanceof ApiError) return { state: 'error', lastSyncedAt: null, message: error.message }
  return { state: 'error', lastSyncedAt: null, message: error instanceof Error ? error.message : String(error) }
}
