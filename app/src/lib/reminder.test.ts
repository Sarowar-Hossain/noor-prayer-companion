import { describe, expect, it } from 'vitest'
import { cleanLine, missingVerses, moveItem, newCustomItem, referenceBn, toBengaliDigits } from '@/lib/reminder'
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

  it('keeps custom text as typed, only collapsing line breaks and spaces', () => {
    const item = newCustomItem('  ধৈর্য\n  ধরো   ', ' — আমি ', [])
    expect(item).toMatchObject({ kind: 'custom', text: 'ধৈর্য ধরো', label: '— আমি', enabled: true })
    expect(item?.id).toMatch(/^c-/)
    expect(cleanLine('a\tb')).toBe('a b')
  })

  it('rejects empty or overlong custom text and a full list', () => {
    expect(newCustomItem('   ', '', [])).toBeNull()
    expect(newCustomItem('ক'.repeat(201), '', [])).toBeNull()
    expect(newCustomItem('ক'.repeat(200), '', [])).not.toBeNull()
    const existing = Array.from({ length: 100 }, (_, index) => ({ id: `c-${index}`, kind: 'custom' as const, text: 'x', label: '', enabled: true }))
    expect(newCustomItem('one more', '', existing)).toBeNull()
  })

  it('reorders by one step and ignores moves past the ends', () => {
    expect(moveItem(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c'])
    expect(moveItem(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'c', 'b'])
    expect(moveItem(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c'])
    expect(moveItem(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c'])
  })

  it('lists bundled verses that are missing from the user list', () => {
    const items = [
      { id: '94-5', kind: 'verse' as const, text: '', label: '', enabled: true },
      { id: 'c-1', kind: 'custom' as const, text: 'my own', label: '', enabled: true },
    ]
    expect(missingVerses(catalog, items).map(verse => verse.id)).toEqual(['2-286'])
  })
})

describe('taskbar reminder settings schema', () => {
  it('defaults to on for settings saved before the feature existed', () => {
    const { taskbarReminder: _omitted, ...legacy } = defaultSettings
    void _omitted
    const parsed = appSettingsSchema.parse(legacy)
    expect(parsed.taskbarReminder).toEqual({ shown: true, language: 'bn', intervalMinutes: 60, paused: false, currentItemId: '', lastChangedAt: 0, monitor: 'all', items: [] })
  })

  it('rejects malformed list items', () => {
    const bad = { ...defaultTaskbarReminder, items: [{ id: 'c-1', kind: 'quote', text: 'x', label: '', enabled: true }] }
    expect(appSettingsSchema.safeParse({ ...defaultSettings, taskbarReminder: bad }).success).toBe(false)
    const long = { ...defaultTaskbarReminder, items: [{ id: 'c-1', kind: 'custom', text: 'x'.repeat(201), label: '', enabled: true }] }
    expect(appSettingsSchema.safeParse({ ...defaultSettings, taskbarReminder: long }).success).toBe(false)
  })

  it('rejects unsupported intervals and languages', () => {
    expect(appSettingsSchema.safeParse({ ...defaultSettings, taskbarReminder: { ...defaultTaskbarReminder, intervalMinutes: 45 } }).success).toBe(false)
    expect(appSettingsSchema.safeParse({ ...defaultSettings, taskbarReminder: { ...defaultTaskbarReminder, language: 'en' } }).success).toBe(false)
  })
})
