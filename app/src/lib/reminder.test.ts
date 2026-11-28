import { describe, expect, it } from 'vitest'
import { currentVerse, referenceBn, shownText, toBengaliDigits } from '@/lib/reminder'
import type { ReminderCatalog, ReminderVerse } from '@/services/native'
import { appSettingsSchema, defaultSettings, defaultTaskbarReminder } from '@/types/settings'

const whole: ReminderVerse = { id: '94-5', surah: 94, ayah: 5, surahNameBn: 'আশ-শারহ', arabicFull: 'full', meaningBn: null, sourceUrl: 'https://quran.com/94/5' }
const part: ReminderVerse = { ...whole, id: '2-286', surah: 2, ayah: 286, surahNameBn: 'আল-বাকারা', arabicFull: 'long ayah text', arabicExcerpt: 'long', sourceUrl: 'https://quran.com/2/286' }
const catalog: ReminderCatalog = { catalogVersion: 1, arabicSource: { name: 'Tanzil', url: 'https://tanzil.net', notice: '' }, bengaliSource: null, verses: [whole, part] }

describe('taskbar reminder helpers', () => {
  it('matches the native reference format and labels excerpts', () => {
    expect(toBengaliDigits(286)).toBe('২৮৬')
    expect(referenceBn(whole)).toBe('সূরা আশ-শারহ · ৯৪:৫')
    expect(referenceBn(part)).toBe('সূরা আল-বাকারা · ২:২৮৬ · আয়াতের অংশ')
  })

  it('never invents a Bengali meaning: falls back to the verified Arabic', () => {
    expect(shownText(whole, 'bn')).toEqual({ text: 'full', rtl: true })
    expect(shownText(part, 'ar')).toEqual({ text: 'long', rtl: true })
    expect(shownText({ ...whole, meaningBn: 'cleared meaning' }, 'bn')).toEqual({ text: 'cleared meaning', rtl: false })
  })

  it('resolves an unknown saved verse to the first one', () => {
    expect(currentVerse(catalog, { ...defaultTaskbarReminder, currentVerseId: '2-286' }).id).toBe('2-286')
    expect(currentVerse(catalog, { ...defaultTaskbarReminder, currentVerseId: 'gone' }).id).toBe('94-5')
  })
})

describe('taskbar reminder settings schema', () => {
  it('defaults to on for settings saved before the feature existed', () => {
    const { taskbarReminder: _omitted, ...legacy } = defaultSettings
    void _omitted
    const parsed = appSettingsSchema.parse(legacy)
    expect(parsed.taskbarReminder).toEqual({ shown: true, language: 'bn', intervalMinutes: 60, paused: false, currentVerseId: '', lastChangedAt: 0 })
  })

  it('rejects unsupported intervals and languages', () => {
    expect(appSettingsSchema.safeParse({ ...defaultSettings, taskbarReminder: { ...defaultTaskbarReminder, intervalMinutes: 45 } }).success).toBe(false)
    expect(appSettingsSchema.safeParse({ ...defaultSettings, taskbarReminder: { ...defaultTaskbarReminder, language: 'en' } }).success).toBe(false)
  })
})
