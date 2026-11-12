import { Temporal } from './temporal'
import {
  locationProfileSchema,
  prayerNames,
  prayerSettingsSchema,
  type LocationProfile,
  type NextPrayer,
  type PrayerDaySchedule,
  type PrayerMethodId,
  type PrayerName,
  type PrayerScheduleSnapshot,
  type PrayerSettings,
  type PrayerTimeEntry,
} from '@/types/settings'

// The polyfill must be installed before Adhan is evaluated in WebView2.
const adhan = await import('adhan')

const methodFactories: Record<PrayerMethodId, () => InstanceType<typeof adhan.CalculationParameters>> = {
  muslimWorldLeague: adhan.CalculationMethod.MuslimWorldLeague,
  karachi: adhan.CalculationMethod.Karachi,
  ummAlQura: adhan.CalculationMethod.UmmAlQura,
  egyptian: adhan.CalculationMethod.Egyptian,
  singapore: adhan.CalculationMethod.Singapore,
  moonsightingCommittee: adhan.CalculationMethod.MoonsightingCommittee,
  northAmerica: adhan.CalculationMethod.NorthAmerica,
  turkey: adhan.CalculationMethod.Turkey,
}

const prayerKeys = {
  Fajr: 'fajr',
  Dhuhr: 'dhuhr',
  Asr: 'asr',
  Maghrib: 'maghrib',
  Isha: 'isha',
} as const satisfies Record<PrayerName, keyof InstanceType<typeof adhan.PrayerTimes>>

const highLatitudeRules = {
  middleOfTheNight: adhan.HighLatitudeRule.MiddleOfTheNight,
  seventhOfTheNight: adhan.HighLatitudeRule.SeventhOfTheNight,
  twilightAngle: adhan.HighLatitudeRule.TwilightAngle,
}

function asInstant(value: string | Temporal.Instant): Temporal.Instant {
  return typeof value === 'string' ? Temporal.Instant.from(value) : value
}

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone.trim()) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format()
    return true
  } catch {
    return false
  }
}

export function validateLocation(location: LocationProfile): void {
  locationProfileSchema.parse(location)
  if (!isValidTimeZone(location.timeZone)) throw new RangeError('Enter a valid IANA time zone, such as Asia/Shanghai.')
}

export function dateKeyInZone(instant: string | Temporal.Instant, timeZone: string): string {
  if (!isValidTimeZone(timeZone)) throw new RangeError('Invalid IANA time zone.')
  return asInstant(instant).toZonedDateTimeISO(timeZone).toPlainDate().toString()
}

export function prayerMethodSignature(settings: PrayerSettings): string {
  const offsets = prayerNames.map(name => `${name}:${settings.offsets[name]}`).join(',')
  return `${settings.methodVersion}|${settings.methodId}|${settings.madhab}|${settings.highLatitudeStrategy}|${offsets}`
}

export function calculatePrayerDay(
  locationInput: LocationProfile,
  settingsInput: PrayerSettings,
  localDate: string,
): PrayerDaySchedule {
  validateLocation(locationInput)
  const location = locationProfileSchema.parse(locationInput)
  const settings = prayerSettingsSchema.parse(settingsInput)
  const plainDate = Temporal.PlainDate.from(localDate)

  // Adhan reads host-local Gregorian fields. Noon avoids host-zone midnight
  // transitions; the resulting prayer values remain absolute UTC instants.
  const calculationDate = new Date(plainDate.year, plainDate.month - 1, plainDate.day, 12)
  const methodFactory = methodFactories[settings.methodId]
  if (!methodFactory) throw new RangeError('Select a supported calculation method.')

  const parameters = methodFactory()
  parameters.madhab = settings.madhab === 'hanafi' ? adhan.Madhab.Hanafi : adhan.Madhab.Shafi
  parameters.rounding = adhan.Rounding.Nearest
  parameters.polarCircleResolution = adhan.PolarCircleResolution.Unresolved
  if (settings.highLatitudeStrategy !== 'none') {
    parameters.highLatitudeRule = highLatitudeRules[settings.highLatitudeStrategy]
  }

  const calculated = new adhan.PrayerTimes(
    new adhan.Coordinates(location.latitude, location.longitude),
    calculationDate,
    parameters,
  )

  // Engine rounding and method-specific adjustments happen inside PrayerTimes.
  // Noor's user offsets are then applied exactly once to the rounded base instant.
  const times = prayerNames.map((prayer): PrayerTimeEntry => {
    const value = calculated[prayerKeys[prayer]]
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
      throw new Error(`${prayer} cannot be calculated for this date and location. Try a supported high-latitude rule.`)
    }
    const offsetMinutes = settings.offsets[prayer]
    const baseInstant = Temporal.Instant.fromEpochMilliseconds(value.getTime())
    return Object.freeze({
      prayer,
      baseInstant: baseInstant.toString(),
      effectiveInstant: baseInstant.add({ minutes: offsetMinutes }).toString(),
      offsetMinutes,
    })
  })

  for (let index = 1; index < times.length; index += 1) {
    if (Temporal.Instant.compare(times[index - 1].effectiveInstant, times[index].effectiveInstant) >= 0) {
      throw new Error('Effective prayer times are not in chronological order. Adjust the offsets before applying them.')
    }
  }

  return Object.freeze({
    serviceLocalDate: plainDate.toString(),
    times: Object.freeze(times),
  })
}

export function createScheduleSnapshotForDate(
  location: LocationProfile,
  settings: PrayerSettings,
  serviceLocalDate: string,
  calculatedAtInput: string | Temporal.Instant,
): PrayerScheduleSnapshot {
  validateLocation(location)
  const today = Temporal.PlainDate.from(serviceLocalDate)
  const calculatedAt = asInstant(calculatedAtInput)
  const days = [-1, 0, 1].map(offset =>
    calculatePrayerDay(location, settings, today.add({ days: offset }).toString()),
  )
  const methodSignature = prayerMethodSignature(settings)
  return Object.freeze({
    serviceLocalDate: today.toString(),
    locationProfileId: location.id,
    timeZone: location.timeZone,
    methodSignature,
    revision: `${location.id}|${location.updatedAt}|${methodSignature}`,
    calculatedAt: calculatedAt.toString(),
    days: Object.freeze(days),
  })
}

export function createScheduleSnapshot(
  location: LocationProfile,
  settings: PrayerSettings,
  nowInput: string | Temporal.Instant,
): PrayerScheduleSnapshot {
  validateLocation(location)
  const now = asInstant(nowInput)
  const today = now.toZonedDateTimeISO(location.timeZone).toPlainDate()
  return createScheduleSnapshotForDate(location, settings, today.toString(), now)
}

export function findNextPrayer(
  snapshot: PrayerScheduleSnapshot,
  nowInput: string | Temporal.Instant,
): NextPrayer | null {
  const now = asInstant(nowInput)
  const next = snapshot.days
    .flatMap(day => day.times.map(time => ({ serviceLocalDate: day.serviceLocalDate, ...time })))
    .filter(time => Temporal.Instant.compare(time.effectiveInstant, now) > 0)
    .sort((a, b) => Temporal.Instant.compare(a.effectiveInstant, b.effectiveInstant))[0]
  return next ? Object.freeze(next) : null
}

export function formatPrayerTime(
  instant: string | Temporal.Instant,
  timeZone: string,
  clockFormat: '12h' | '24h',
  includeSeconds = false,
): string {
  const value = asInstant(instant)
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    second: includeSeconds ? '2-digit' : undefined,
    hourCycle: clockFormat === '12h' ? 'h12' : 'h23',
  }).format(new Date(value.epochMilliseconds))
}

export function formatServiceDate(instant: string | Temporal.Instant, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(new Date(asInstant(instant).epochMilliseconds))
}

export function formatCountdown(
  target: string | Temporal.Instant,
  nowInput: string | Temporal.Instant,
  includeSeconds = true,
): string {
  const remainingSeconds = Math.max(0, Math.floor((asInstant(target).epochMilliseconds - asInstant(nowInput).epochMilliseconds) / 1000))
  const hours = Math.floor(remainingSeconds / 3600)
  const minutes = Math.floor((remainingSeconds % 3600) / 60)
  const seconds = remainingSeconds % 60
  const parts = includeSeconds ? [hours, minutes, seconds] : [hours, minutes]
  return parts.map(value => String(value).padStart(2, '0')).join(':')
}
