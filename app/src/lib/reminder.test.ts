import { describe, expect, it } from 'vitest'
import { freshReminder, buildDiagnosticsReport, cleanLine, describeReason, displayText, formatMinute, formatPrayerCountdown, isFixableReason, isOvernight, isWithinSchedule, marqueeOffset, missingVerses, moveItem, newCustomItem, newPrayerItem, parseMinute, referenceBn, referenceEn, referenceFor, reorderItem, taskbarCharBudget, toBengaliDigits } from '@/lib/reminder'
import { fill, reminderDictionaries } from '@/lib/reminder-i18n'
import type { ReminderCatalog, ReminderVerse } from '@/services/native'
import { appSettingsSchema, defaultReminderSchedule, defaultSettings, defaultTaskbarReminder, type ReminderItem } from '@/types/settings'

const whole: ReminderVerse = { id: '94-5', surah: 94, ayah: 5, surahNameBn: 'আশ-শারহ', surahNameEn: 'Ash-Sharh', arabicFull: 'full', meaningBn: null, sourceUrl: 'https://quran.com/94/5' }
const part: ReminderVerse = { ...whole, id: '2-286', surah: 2, ayah: 286, surahNameBn: 'আল-বাকারা', surahNameEn: 'Al-Baqarah', arabicFull: 'long ayah text', arabicExcerpt: 'long', sourceUrl: 'https://quran.com/2/286' }
const catalog: ReminderCatalog = { catalogVersion: 1, arabicSource: { name: 'Tanzil', url: 'https://tanzil.net', notice: '' }, bengaliSource: null, verses: [whole, part] }
const item = (change: Partial<ReminderItem>): ReminderItem => ({ id: 'c-1', kind: 'custom', text: 'x', label: '', enabled: true, favorite: false, screen: '', ...change })

describe('taskbar reminder helpers', () => {
  it('matches the native reference format and labels excerpts', () => {
    expect(toBengaliDigits(286)).toBe('২৮৬')
    expect(referenceBn(whole)).toBe('সূরা আশ-শারহ · ৯৪:৫')
    expect(referenceBn(part)).toBe('সূরা আল-বাকারা · ২:২৮৬ · আয়াতের অংশ')
  })

  it('keeps custom text as typed, only collapsing line breaks and spaces', () => {
    const created = newCustomItem('  ধৈর্য\n  ধরো   ', ' — আমি ', [])
    expect(created).toMatchObject({ kind: 'custom', text: 'ধৈর্য ধরো', label: '— আমি', enabled: true, favorite: false, screen: '' })
    expect(created?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(cleanLine('a\tb')).toBe('a b')
  })

  it('rejects empty or overlong custom text and a full list', () => {
    expect(newCustomItem('   ', '', [])).toBeNull()
    expect(newCustomItem('ক'.repeat(201), '', [])).toBeNull()
    expect(newCustomItem('ক'.repeat(200), '', [])).not.toBeNull()
    const existing = Array.from({ length: 100 }, (_, index) => item({ id: `c-${index}` }))
    expect(newCustomItem('one more', '', existing)).toBeNull()
  })

  it('reorders by one step and ignores moves past the ends', () => {
    expect(moveItem(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c'])
    expect(moveItem(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'c', 'b'])
    expect(moveItem(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c'])
    expect(moveItem(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c'])
  })

  it('lists bundled verses that are missing from the user list', () => {
    const items = [item({ id: '94-5', kind: 'verse', text: '' }), item({ text: 'my own' })]
    expect(missingVerses(catalog, items).map(verse => verse.id)).toEqual(['2-286'])
  })
})

describe('taskbar reminder settings schema', () => {
  it('defaults to on for settings saved before the feature existed', () => {
    const { taskbarReminder: _omitted, ...legacy } = defaultSettings
    void _omitted
    const parsed = appSettingsSchema.parse(legacy)
    expect(parsed.taskbarReminder).toEqual({ ...defaultTaskbarReminder, shown: true, language: 'bn', intervalMinutes: 60, paused: false, currentItemId: '', lastChangedAt: 0, monitor: 'all', items: [], uiLanguage: 'en', schedule: defaultReminderSchedule })
  })

  it('rejects malformed list items', () => {
    const bad = { ...defaultTaskbarReminder, items: [{ id: 'c-1', kind: 'quote', text: 'x', label: '', enabled: true }] }
    expect(appSettingsSchema.safeParse({ ...defaultSettings, taskbarReminder: bad }).success).toBe(false)
    const long = { ...defaultTaskbarReminder, items: [{ id: 'c-1', kind: 'custom', text: 'x'.repeat(201), label: '', enabled: true }] }
    expect(appSettingsSchema.safeParse({ ...defaultSettings, taskbarReminder: long }).success).toBe(false)
  })

  it('rejects unsupported intervals and interface languages', () => {
    const parse = (change: object) => appSettingsSchema.safeParse({ ...defaultSettings, taskbarReminder: { ...defaultTaskbarReminder, ...change } }).success
    expect(parse({ intervalMinutes: 45 })).toBe(false)
    expect(parse({ intervalMinutes: 1440 })).toBe(true)
    expect(parse({ language: 'en' })).toBe(false)
    expect(parse({ uiLanguage: 'fr' })).toBe(false)
    expect(parse({ schedule: { ...defaultReminderSchedule, days: [true] } })).toBe(false)
  })

  it('upgrades older item data with safe defaults', () => {
    const parsed = appSettingsSchema.parse({ ...defaultSettings, taskbarReminder: { ...defaultTaskbarReminder, items: [{ id: 'c-1', kind: 'custom', text: 'hi', label: '', enabled: true }] } })
    expect(parsed.taskbarReminder.items[0]).toMatchObject({ favorite: false, screen: '' })
    expect(parsed.taskbarReminder.schedule.days).toHaveLength(7)
    expect(newPrayerItem()).toMatchObject({ id: 'prayer-next', kind: 'prayer', enabled: true })
  })
})

describe('taskbar reminder additions', () => {
  it('formats English references like the native app and picks by language', () => {
    expect(referenceEn(whole)).toBe('Surah Ash-Sharh · 94:5')
    expect(referenceEn(part)).toBe('Surah Al-Baqarah · 2:286 · part of the ayah')
    expect(referenceFor(whole, 'en')).toBe('Surah Ash-Sharh · 94:5')
    expect(referenceFor(whole, 'bn')).toBe('সূরা আশ-শারহ · ৯৪:৫')
  })

  it('reorders by drag position', () => {
    expect(reorderItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd'])
    expect(reorderItem(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c'])
    expect(reorderItem(['a', 'b'], 1, 1)).toEqual(['a', 'b'])
    expect(reorderItem(['a', 'b'], 5, 0)).toEqual(['a', 'b'])
  })

  it('writes the prayer countdown the same way in English and Bengali', () => {
    const at = 1_000_000_000
    expect(formatPrayerCountdown('Asr', at + 80 * 60_000, at, 'en')).toBe('Asr · in 1 h 20 min')
    expect(formatPrayerCountdown('Asr', at + 120 * 60_000, at, 'en')).toBe('Asr · in 2 h')
    expect(formatPrayerCountdown('Fajr', at + 5 * 60_000 - 1000, at, 'en')).toBe('Fajr · in 5 min')
    expect(formatPrayerCountdown('Asr', at + 80 * 60_000, at, 'bn')).toBe('আসর · ১ ঘণ্টা ২০ মিনিট বাকি')
    expect(formatPrayerCountdown('Isha', at, at, 'bn')).toBe('এশা · এখন')
    const view = { id: 'prayer-next', kind: 'prayer' as const, text: '', rtl: false, reference: '', isExcerpt: false, favorite: false, monitorId: 'primary', verse: null, prayer: { name: 'Maghrib' as const, atMs: at + 10 * 60_000 } }
    expect(displayText(view, at, 'en')).toBe('Maghrib · in 10 min')
    expect(displayText({ ...view, kind: 'custom', text: 'as typed', prayer: null }, at, 'en')).toBe('as typed')
  })

  it('scrolls only long text: pause, scroll at 45 px/s, pause, restart', () => {
    expect(marqueeOffset(10_000, 0)).toBe(0)
    expect(marqueeOffset(0, 90)).toBe(0)
    expect(marqueeOffset(2400, 90)).toBe(0)
    expect(marqueeOffset(2500 + 1000, 90)).toBeCloseTo(45)
    expect(marqueeOffset(2500 + 2000, 90)).toBeCloseTo(90)
    expect(marqueeOffset(2500 + 2000 + 1999, 90)).toBe(90)
    expect(marqueeOffset(2500 + 2000 + 2000, 90)).toBe(0)
    expect(taskbarCharBudget(false)).toBeLessThan(taskbarCharBudget(true))
  })

  it('converts schedule minutes and checks days and hours, including overnight windows', () => {
    expect(formatMinute(8 * 60 + 5)).toBe('08:05')
    expect(parseMinute('22:30')).toBe(22 * 60 + 30)
    expect(parseMinute('24:00')).toBeNull()
    expect(parseMinute('nope')).toBeNull()
    const sunday = new Date(2026, 10, 29, 9, 0)
    const monday = new Date(2026, 10, 30, 9, 0)
    const workdays = { ...defaultReminderSchedule, enabled: true, days: [false, true, true, true, true, true, false] }
    expect(isWithinSchedule({ ...workdays, enabled: false }, sunday)).toBe(true)
    expect(isWithinSchedule(workdays, sunday)).toBe(false)
    expect(isWithinSchedule(workdays, monday)).toBe(true)
    expect(isWithinSchedule(workdays, new Date(2026, 10, 30, 7, 59))).toBe(false)
    expect(isWithinSchedule(workdays, new Date(2026, 10, 30, 22, 0))).toBe(false)
    const night = { ...defaultReminderSchedule, enabled: true, startMinute: 22 * 60, endMinute: 6 * 60, days: [false, true, false, false, false, false, false] }
    expect(isOvernight(night)).toBe(true)
    expect(isWithinSchedule(night, new Date(2026, 10, 30, 23, 0))).toBe(true)
    expect(isWithinSchedule(night, new Date(2026, 11, 1, 5, 0))).toBe(true)
    expect(isWithinSchedule(night, new Date(2026, 11, 1, 23, 0))).toBe(false)
  })

  it('explains hidden reasons and builds a copyable report', () => {
    const t = reminderDictionaries.en
    expect(describeReason(t, 'noRoom')?.fix).toBeTruthy()
    expect(describeReason(t, 'fullscreenApp')?.fix).toBeNull()
    expect(describeReason(t, 'mystery')).toBeNull()
    expect(describeReason(t, null)).toBeNull()
    expect(isFixableReason('noRoom')).toBe(true)
    expect(isFixableReason('snoozed')).toBe(false)
    const report = buildDiagnosticsReport(
      { windowsBuild: '26300', appVersion: '0.1.0', logPath: 'C:/log', updatedAt: 1, monitors: [{ id: 'm1', label: 'Display 1', primary: true, taskbar: { left: 0, top: 1528, right: 2560, bottom: 1600 }, dpi: 144, autoHide: false, startLeft: 949, widgetsRight: null, lastIconRight: 1611, trayLeft: 2089, slot: 'right', reason: null }] },
      { visible: true, hiddenReason: null, shownOn: ['m1'], snoozedUntil: 0 },
    )
    expect(report).toContain('Windows build 26300')
    expect(report).toContain('slot right')
    expect(report).toContain('Status: visible')
  })
})

describe('reminder i18n', () => {
  const en = reminderDictionaries.en as unknown as Record<string, unknown>
  const bn = reminderDictionaries.bn as unknown as Record<string, unknown>

  it('has the same keys in English and Bengali with no empty strings', () => {
    expect(Object.keys(bn).sort()).toEqual(Object.keys(en).sort())
    for (const key of Object.keys(en)) {
      expect(typeof bn[key], key).toBe(typeof en[key])
      if (typeof en[key] === 'string') {
        expect((en[key] as string).length, key).toBeGreaterThan(0)
        expect((bn[key] as string).length, key).toBeGreaterThan(0)
      }
    }
  })

  it('keeps the same placeholders in both languages and lists seven day names', () => {
    const slots = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()
    for (const key of Object.keys(en)) {
      if (typeof en[key] === 'string') expect(slots(bn[key] as string), key).toEqual(slots(en[key] as string))
    }
    expect(reminderDictionaries.en.dayNames).toHaveLength(7)
    expect(reminderDictionaries.bn.dayNames).toHaveLength(7)
    expect(Object.keys(reminderDictionaries.bn.prayerNames)).toEqual(['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'])
    expect(fill('a {x} b {y}', { x: 1, y: 'z' })).toBe('a 1 b z')
  })

  it('has an interval label for every interval', () => {
    for (const language of ['en', 'bn'] as const) {
      const dictionary = reminderDictionaries[language] as unknown as Record<string, string>
      for (const minutes of [0, 15, 30, 60, 120, 240, 1440]) expect(dictionary[`interval_${minutes}`], `${language} ${minutes}`).toBeTruthy()
    }
  })

  it('has a reason text for every native hidden reason', () => {
    for (const reason of ['starting', 'turnedOff', 'noItems', 'noTaskbar', 'autoHide', 'fullscreenApp', 'verticalTaskbar', 'notMeasurable', 'noRoom', 'snoozed', 'outsideSchedule']) {
      expect(describeReason(reminderDictionaries.bn, reason)?.why, reason).toBeTruthy()
    }
  })
})

describe('freshReminder', () => {
  it('replaces the previous account’s list with the fresh-install list and keeps device-only choices', () => {
    const mine = { ...defaultTaskbarReminder, monitor: 'DISPLAY2', paused: true, intervalMinutes: 15 as const, shuffle: true, currentItemId: 'c-1', items: [item({ text: 'private' })] }
    const fresh = freshReminder(mine, catalog)
    expect(fresh.items.map(entry => entry.id)).toEqual(['94-5', '2-286', 'prayer-next'])
    expect(JSON.stringify(fresh)).not.toContain('private')
    expect(fresh).toMatchObject({ currentItemId: '', intervalMinutes: 60, shuffle: false, monitor: 'DISPLAY2', paused: true })
  })
})
