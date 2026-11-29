import type { ReminderCatalog, ReminderDiagnostics, ReminderStatus, ReminderVerse, ReminderView } from '@/services/native'
import { fill, reminderText, type ReminderLanguage, type ReminderText } from '@/lib/reminder-i18n'
import { defaultTaskbarReminder, prayerItemId, reminderItemLimits, type ReminderItem, type ReminderSchedule, type TaskbarReminderSettings } from '@/types/settings'

const bengaliDigits = '০১২৩৪৫৬৭৮৯'

export function toBengaliDigits(value: number): string {
  return String(value).replace(/[0-9]/g, digit => bengaliDigits[Number(digit)])
}

export function isExcerpt(verse: ReminderVerse): boolean {
  return Boolean(verse.arabicExcerpt)
}

/** Mirrors the native `Verse::reference_bn`, e.g. "সূরা আশ-শারহ · ৯৪:৫". */
export function referenceBn(verse: ReminderVerse): string {
  const base = `সূরা ${verse.surahNameBn} · ${toBengaliDigits(verse.surah)}:${toBengaliDigits(verse.ayah)}`
  return isExcerpt(verse) ? `${base} · আয়াতের অংশ` : base
}

/** Mirrors the native `Verse::reference_en`, e.g. "Surah Ash-Sharh · 94:5". */
export function referenceEn(verse: ReminderVerse): string {
  const base = `Surah ${verse.surahNameEn || verse.surah} · ${verse.surah}:${verse.ayah}`
  return isExcerpt(verse) ? `${base} · part of the ayah` : base
}

export function referenceFor(verse: ReminderVerse, language: ReminderLanguage): string {
  return language === 'bn' ? referenceBn(verse) : referenceEn(verse)
}

export function localDigits(value: number, language: ReminderLanguage): string {
  return language === 'bn' ? toBengaliDigits(value) : String(value)
}

/** Collapse whitespace so a pasted multi-line quote fits the single taskbar line. */
export function cleanLine(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
}

export function newCustomItem(text: string, label: string, existing: readonly ReminderItem[]): ReminderItem | null {
  const cleanText = cleanLine(text)
  if (!cleanText || [...cleanText].length > reminderItemLimits.text || existing.length >= reminderItemLimits.items) return null
  const taken = new Set(existing.map(item => item.id))
  let id = ''
  // A UUID, so the message can be stored on the Noor server under the same id.
  do { id = crypto.randomUUID() } while (taken.has(id))
  return { id, kind: 'custom', text: cleanText, label: [...cleanLine(label)].slice(0, reminderItemLimits.label).join(''), enabled: true, favorite: false, screen: '' }
}

export function moveItem<T>(items: readonly T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta
  if (index < 0 || index >= items.length || target < 0 || target >= items.length) return [...items]
  const next = [...items]
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}

/** Bundled verses that are not in the user's list (removed earlier or added by an update). */
export function missingVerses(catalog: ReminderCatalog, items: readonly ReminderItem[]): ReminderVerse[] {
  const present = new Set(items.filter(item => item.kind === 'verse').map(item => item.id))
  return catalog.verses.filter(verse => !present.has(verse.id))
}

export function newPrayerItem(): ReminderItem {
  return { id: prayerItemId, kind: 'prayer', text: '', label: '', enabled: true, favorite: false, screen: '' }
}

/**
 * The taskbar reminder of a fresh install: every bundled verse, then the prayer countdown (the same list the
 * native app starts with), default rotation options. Device-only choices (screen, pause, language) are kept.
 * Used when a different account signs in on this PC, so nothing of the previous account is carried over.
 */
export function freshReminder(current: TaskbarReminderSettings, catalog: ReminderCatalog | null): TaskbarReminderSettings {
  const verses: ReminderItem[] = (catalog?.verses ?? []).map(verse => ({ id: verse.id, kind: 'verse', text: '', label: '', enabled: true, favorite: false, screen: '' }))
  const { intervalMinutes, shuffle, favoritesOnly, uiLanguage, schedule } = defaultTaskbarReminder
  return { ...current, items: [...verses, newPrayerItem()], currentItemId: '', intervalMinutes, shuffle, favoritesOnly, uiLanguage, schedule }
}

/** Move the item at `from` so it ends up at index `to` (drag and drop). */
export function reorderItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= items.length || to < 0 || to >= items.length || from === to) return [...items]
  const next = [...items]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  return next
}

/** Same wording as the native taskbar text for the prayer countdown. */
export function formatPrayerCountdown(name: string, atMs: number, nowMs: number, language: ReminderLanguage): string {
  const t = reminderText(language)
  const label = t.prayerNames[name] ?? name
  const minutes = Math.ceil((atMs - nowMs) / 60_000)
  if (minutes <= 0) return fill(t.prayerNow, { name: label })
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  const parts: string[] = []
  if (hours > 0) parts.push(fill(t.hourShort, { n: localDigits(hours, language) }))
  if (rest > 0) parts.push(fill(t.minuteShort, { n: localDigits(rest, language) }))
  return fill(t.prayerIn, { name: label, time: parts.join(' ') })
}

/** Rough number of characters that fit on the taskbar line (about 520 px wide). */
export function taskbarCharBudget(hasSmallLine: boolean): number {
  return hasSmallLine ? 55 : 45
}

export const taskbarLineWidthPx = 520
const marqueeStartPauseMs = 2500
const marqueeEndPauseMs = 2000
export const marqueeSpeedPxPerSecond = 45

/** Horizontal scroll distance (px) at `elapsedMs` for text `overflowPx` wider than its box. */
export function marqueeOffset(elapsedMs: number, overflowPx: number): number {
  if (overflowPx <= 0) return 0
  const scrollMs = (overflowPx / marqueeSpeedPxPerSecond) * 1000
  const cycle = marqueeStartPauseMs + scrollMs + marqueeEndPauseMs
  const t = ((elapsedMs % cycle) + cycle) % cycle
  if (t < marqueeStartPauseMs) return 0
  if (t < marqueeStartPauseMs + scrollMs) return ((t - marqueeStartPauseMs) / 1000) * marqueeSpeedPxPerSecond
  return overflowPx
}

export function formatMinute(minute: number): string {
  const clamped = Math.min(1439, Math.max(0, Math.round(minute)))
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`
}

export function parseMinute(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  if (!match) return null
  const hours = Number(match[1])
  const minutes = Number(match[2])
  return hours > 23 || minutes > 59 ? null : hours * 60 + minutes
}

export function isOvernight(schedule: Pick<ReminderSchedule, 'startMinute' | 'endMinute'>): boolean {
  return schedule.startMinute > schedule.endMinute
}

/** Mirrors the native schedule check. `date` is local time. */
export function isWithinSchedule(schedule: ReminderSchedule, date: Date): boolean {
  if (!schedule.enabled) return true
  const minute = date.getHours() * 60 + date.getMinutes()
  const { startMinute, endMinute } = schedule
  const day = date.getDay()
  if (startMinute <= endMinute) return Boolean(schedule.days[day]) && minute >= startMinute && minute < endMinute
  // Overnight: the late part belongs to today, the early part to the day that started it.
  if (minute >= startMinute) return Boolean(schedule.days[day])
  if (minute < endMinute) return Boolean(schedule.days[(day + 6) % 7])
  return false
}

/** Nearby reasons that the user can fix from the dashboard. */
export const fixableReasons = ['noRoom', 'notMeasurable', 'noTaskbar'] as const

/** The line the taskbar shows: the live countdown for a prayer item, otherwise the resolved text. */
export function displayText(view: ReminderView, nowMs: number, language: ReminderLanguage): string {
  if (view.kind === 'prayer' && view.prayer) return formatPrayerCountdown(view.prayer.name, view.prayer.atMs, nowMs, language)
  return view.text
}

export type ReasonDescription = { why: string; fix: string | null }

/** Plain explanation (and fix steps, where there are any) for a native `hiddenReason`. */
export function describeReason(t: ReminderText, reason: string | null): ReasonDescription | null {
  if (!reason) return null
  const dictionary = t as unknown as Record<string, string | undefined>
  const why = dictionary[`why_${reason}`]
  if (!why) return null
  return { why, fix: dictionary[`fix_${reason}`] ?? null }
}

export function isFixableReason(reason: string | null): boolean {
  return (fixableReasons as readonly string[]).includes(reason ?? '')
}

export function formatClockTime(unixSeconds: number, language: ReminderLanguage): string {
  return new Date(unixSeconds * 1000).toLocaleTimeString(language === 'bn' ? 'bn-BD' : 'en-US', { hour: 'numeric', minute: '2-digit' })
}

/** Plain-text report users can paste when asking for help. */
export function buildDiagnosticsReport(diagnostics: ReminderDiagnostics, status: ReminderStatus | null): string {
  const lines = [
    `Noor ${diagnostics.appVersion} · Windows build ${diagnostics.windowsBuild}`,
    `Status: ${status ? (status.visible ? 'visible' : `hidden (${status.hiddenReason ?? 'unknown'})`) : 'unknown'}`,
    `Log: ${diagnostics.logPath}`,
  ]
  for (const monitor of diagnostics.monitors) {
    const bar = monitor.taskbar
    lines.push(
      `${monitor.label}${monitor.primary ? ' (main)' : ''}: taskbar ${bar.left},${bar.top} to ${bar.right},${bar.bottom} · dpi ${monitor.dpi} · autoHide ${monitor.autoHide}`,
      `  start ${monitor.startLeft ?? '-'} · widgets ${monitor.widgetsRight ?? '-'} · lastIcon ${monitor.lastIconRight ?? '-'} · tray ${monitor.trayLeft ?? '-'} · slot ${monitor.slot ?? 'none'} · reason ${monitor.reason ?? 'none'}`,
    )
  }
  return lines.join('\n')
}
