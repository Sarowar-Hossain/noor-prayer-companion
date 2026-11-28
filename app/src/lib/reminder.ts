import type { ReminderCatalog, ReminderVerse } from '@/services/native'
import type { TaskbarReminderSettings } from '@/types/settings'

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

export function currentVerse(catalog: ReminderCatalog, reminder: TaskbarReminderSettings): ReminderVerse {
  return catalog.verses.find(verse => verse.id === reminder.currentVerseId) ?? catalog.verses[0]
}

/** What the taskbar line shows: a cleared Bengali meaning, otherwise the Arabic text. */
export function shownText(verse: ReminderVerse, language: TaskbarReminderSettings['language']): { text: string; rtl: boolean } {
  if (language === 'bn' && verse.meaningBn) return { text: verse.meaningBn, rtl: false }
  return { text: verse.arabicExcerpt ?? verse.arabicFull, rtl: true }
}
