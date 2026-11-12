import { describe, expect, it } from 'vitest'
import { Temporal } from './temporal'
import {
  calculatePrayerDay,
  createScheduleSnapshot,
  dateKeyInZone,
  findNextPrayer,
  formatCountdown,
  formatPrayerTime,
} from './prayerEngine'
import {
  defaultPrayerSettings,
  prayerNames,
  type LocationProfile,
  type PrayerName,
  type PrayerSettings,
} from '@/types/settings'

const wuhan: LocationProfile = {
  id: 'wuhan-cn',
  label: 'Wuhan, Hubei, China',
  city: 'Wuhan',
  region: 'Hubei',
  country: 'China',
  latitude: 30.5928,
  longitude: 114.3055,
  timeZone: 'Asia/Shanghai',
  source: 'manual_city',
  updatedAt: '2026-11-10T00:00:00.000Z',
}

const newYork: LocationProfile = {
  ...wuhan,
  id: 'new-york-us',
  label: 'New York, NY, United States',
  latitude: 40.7128,
  longitude: -74.006,
  timeZone: 'America/New_York',
}

const settings = (extra: Partial<PrayerSettings> = {}): PrayerSettings => ({
  ...defaultPrayerSettings,
  ...extra,
  offsets: { ...defaultPrayerSettings.offsets, ...extra.offsets },
})

function localMinutes(instant: string, timeZone: string): number {
  const time = Temporal.Instant.from(instant).toZonedDateTimeISO(timeZone).toPlainTime()
  return time.hour * 60 + time.minute
}

// Independent AlAdhan API responses retrieved 2026-11-11. These are comparison
// fixtures, not mosque-authoritative times. Endpoint: api.aladhan.com/v1/timings.
const referenceCases = [
  {
    location: wuhan,
    date: '2026-11-10',
    reference: { Fajr: '05:22', Dhuhr: '12:07', Asr: '15:08', Maghrib: '17:29', Isha: '18:46' },
  },
  {
    location: newYork,
    date: '2026-03-08',
    reference: { Fajr: '05:48', Dhuhr: '13:07', Asr: '16:21', Maghrib: '18:55', Isha: '20:21' },
  },
  {
    location: newYork,
    date: '2026-11-01',
    reference: { Fajr: '04:54', Dhuhr: '11:40', Asr: '14:29', Maghrib: '16:52', Isha: '18:20' },
  },
]

describe('offline prayer engine', () => {
  it.each(referenceCases)('stays within two minutes of the independent reference for $location.id on $date', ({ location, date, reference }) => {
    const day = calculatePrayerDay(location, settings(), date)
    for (const prayer of prayerNames) {
      const entry = day.times.find(time => time.prayer === prayer)!
      const [hour, minute] = reference[prayer].split(':').map(Number)
      expect(Math.abs(localMinutes(entry.baseInstant, location.timeZone) - (hour * 60 + minute))).toBeLessThanOrEqual(2)
    }
  })

  it('uses service-local dates, absolute instants, and explicit clock formatting', () => {
    const day = calculatePrayerDay(wuhan, settings(), '2026-11-10')
    expect(day.serviceLocalDate).toBe('2026-11-10')
    expect(day.times).toHaveLength(5)
    for (const entry of day.times) {
      expect(Temporal.Instant.from(entry.baseInstant).toZonedDateTimeISO(wuhan.timeZone).toPlainDate().toString()).toBe(day.serviceLocalDate)
    }
    expect(formatPrayerTime(day.times[0].baseInstant, wuhan.timeZone, '24h')).toBe('05:22')
    expect(formatPrayerTime(day.times[0].baseInstant, wuhan.timeZone, '12h')).toBe('5:22 AM')
  })

  it('applies each user offset once while retaining the calculated base', () => {
    const base = calculatePrayerDay(wuhan, settings(), '2026-11-10')
    const adjusted = calculatePrayerDay(wuhan, settings({ offsets: { ...defaultPrayerSettings.offsets, Fajr: 7 } }), '2026-11-10')
    expect(adjusted.times[0].baseInstant).toBe(base.times[0].baseInstant)
    expect(Temporal.Instant.from(adjusted.times[0].effectiveInstant).epochMilliseconds - Temporal.Instant.from(base.times[0].effectiveInstant).epochMilliseconds).toBe(420000)
    expect(adjusted.times[0].offsetMinutes).toBe(7)
  })

  it('fails closed for invalid coordinates, zones, offsets, and ordering', () => {
    expect(() => calculatePrayerDay({ ...wuhan, latitude: 91 }, settings(), '2026-11-10')).toThrow()
    expect(() => calculatePrayerDay({ ...wuhan, longitude: -181 }, settings(), '2026-11-10')).toThrow()
    expect(() => calculatePrayerDay({ ...wuhan, timeZone: 'Mars/Olympus' }, settings(), '2026-11-10')).toThrow(/IANA/)
    expect(() => calculatePrayerDay(wuhan, settings({ offsets: { ...defaultPrayerSettings.offsets, Fajr: 1.5 } }), '2026-11-10')).toThrow()
    expect(() => calculatePrayerDay(wuhan, settings({ offsets: { ...defaultPrayerSettings.offsets, Dhuhr: 120, Asr: -120 } }), '2026-11-10')).toThrow(/chronological/)
  })

  it('never fabricates unresolved polar times', () => {
    const northPole = { ...wuhan, id: 'north-pole', latitude: 89.9, longitude: 0, timeZone: 'UTC' }
    expect(() => calculatePrayerDay(northPole, settings(), '2026-06-21')).toThrow(/cannot be calculated/)
  })

  it('selects tomorrow Fajr after Isha using absolute instants', () => {
    const now = Temporal.Instant.from('2026-11-10T15:00:00Z')
    const snapshot = createScheduleSnapshot(wuhan, settings(), now)
    const next = findNextPrayer(snapshot, now)!
    expect(next.prayer).toBe('Fajr')
    expect(next.serviceLocalDate).toBe('2026-11-11')
    expect(formatCountdown(next.effectiveInstant, now)).toMatch(/^\d{2}:\d{2}:\d{2}$/)
  })

  it('keeps New York prayer dates correct through both DST transitions', () => {
    for (const date of ['2026-03-08', '2026-11-01']) {
      const day = calculatePrayerDay(newYork, settings(), date)
      for (const entry of day.times) {
        expect(Temporal.Instant.from(entry.baseInstant).toZonedDateTimeISO(newYork.timeZone).toPlainDate().toString()).toBe(date)
      }
    }
  })

  it('derives different service-local dates from the same instant', () => {
    const now = '2026-11-10T16:30:00Z'
    expect(dateKeyInZone(now, 'Asia/Shanghai')).toBe('2026-11-11')
    expect(dateKeyInZone(now, 'America/New_York')).toBe('2026-11-10')
  })

  it('handles leap day and year-boundary schedule windows', () => {
    const leap = createScheduleSnapshot(wuhan, settings(), '2024-02-29T04:00:00Z')
    expect(leap.days.map(day => day.serviceLocalDate)).toEqual(['2024-02-28', '2024-02-29', '2024-03-01'])
    const year = createScheduleSnapshot(wuhan, settings(), '2026-12-31T16:00:00Z')
    expect(year.serviceLocalDate).toBe('2027-01-01')
    expect(year.days.map(day => day.serviceLocalDate)).toEqual(['2026-12-31', '2027-01-01', '2027-01-02'])
  })

  it('makes Hanafi Asr later than Standard without changing the other base prayers', () => {
    const standard = calculatePrayerDay(wuhan, settings(), '2026-11-10')
    const hanafi = calculatePrayerDay(wuhan, settings({ madhab: 'hanafi' }), '2026-11-10')
    for (const prayer of prayerNames.filter(name => name !== 'Asr')) {
      expect(hanafi.times.find(time => time.prayer === prayer)?.baseInstant).toBe(standard.times.find(time => time.prayer === prayer)?.baseInstant)
    }
    expect(Temporal.Instant.compare(hanafi.times[2].baseInstant, standard.times[2].baseInstant)).toBe(1)
  })

  it('preserves Umm al-Qura Isha as Maghrib plus ninety minutes', () => {
    const day = calculatePrayerDay(wuhan, settings({ methodId: 'ummAlQura' }), '2026-11-10')
    const maghrib = day.times.find(time => time.prayer === 'Maghrib')!
    const isha = day.times.find(time => time.prayer === 'Isha')!
    expect(Temporal.Instant.from(isha.baseInstant).epochMilliseconds - Temporal.Instant.from(maghrib.baseInstant).epochMilliseconds).toBe(90 * 60 * 1000)
  })

  it('publishes an immutable three-day snapshot with a deterministic revision', () => {
    const now = '2026-11-10T04:00:00Z'
    const snapshot = createScheduleSnapshot(wuhan, settings(), now)
    expect(snapshot.days.map(day => day.serviceLocalDate)).toEqual(['2026-11-09', '2026-11-10', '2026-11-11'])
    expect(snapshot.revision).toBe(createScheduleSnapshot(wuhan, settings(), '2026-11-10T04:01:00Z').revision)
    expect(Object.isFrozen(snapshot)).toBe(true)
    expect(Object.isFrozen(snapshot.days)).toBe(true)
    expect(Object.isFrozen(snapshot.days[0].times[0])).toBe(true)
  })

  it('returns the first strictly future effective prayer and a zero floor countdown', () => {
    const now = Temporal.Instant.from('2026-11-10T04:00:00Z')
    const snapshot = createScheduleSnapshot(wuhan, settings(), now)
    const first = findNextPrayer(snapshot, now)!
    expect(first.serviceLocalDate).toBe('2026-11-10')
    expect(formatCountdown(first.effectiveInstant, first.effectiveInstant)).toBe('00:00:00')
    expect(formatCountdown(first.effectiveInstant, first.effectiveInstant, false)).toBe('00:00')
    expect(formatCountdown(first.effectiveInstant, first.effectiveInstant)).not.toContain('-')
    expect(prayerNames).toContain(first.prayer as PrayerName)
  })
})
