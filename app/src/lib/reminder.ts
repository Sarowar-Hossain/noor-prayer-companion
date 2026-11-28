import type { ReminderCatalog, ReminderVerse } from '@/services/native'
import { reminderItemLimits, type ReminderItem } from '@/types/settings'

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
  do { id = `c-${Math.random().toString(36).slice(2, 10)}` } while (taken.has(id))
  return { id, kind: 'custom', text: cleanText, label: [...cleanLine(label)].slice(0, reminderItemLimits.label).join(''), enabled: true }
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
