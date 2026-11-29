import { z } from 'zod'

export const prayerNames = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'] as const
export type PrayerName = typeof prayerNames[number]

export const prayerMethodIds = [
  'muslimWorldLeague',
  'karachi',
  'ummAlQura',
  'egyptian',
  'singapore',
  'moonsightingCommittee',
  'northAmerica',
  'turkey',
] as const
export type PrayerMethodId = typeof prayerMethodIds[number]

export const highLatitudeStrategies = [
  'none',
  'middleOfTheNight',
  'seventhOfTheNight',
  'twilightAngle',
] as const
export type HighLatitudeStrategy = typeof highLatitudeStrategies[number]

export const locationProfileSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1).max(120),
  city: z.string().min(1).max(100).optional(),
  region: z.string().min(1).max(100).optional(),
  country: z.string().min(1).max(100).optional(),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  timeZone: z.string().min(1).max(100),
  source: z.enum(['manual_city', 'manual_coordinates', 'geolocation', 'ip_approximate']),
  updatedAt: z.string().min(1),
})

export type LocationProfile = z.infer<typeof locationProfileSchema>

export const prayerSettingsSchema = z.object({
  methodId: z.enum(prayerMethodIds),
  methodVersion: z.literal('adhan@4.4.6'),
  madhab: z.enum(['standard', 'hanafi']),
  highLatitudeStrategy: z.enum(highLatitudeStrategies),
  offsets: z.record(z.enum(prayerNames), z.number().int().min(-120).max(120)),
})

export type PrayerSettings = z.infer<typeof prayerSettingsSchema>

export const defaultPrayerSettings: PrayerSettings = {
  methodId: 'muslimWorldLeague',
  methodVersion: 'adhan@4.4.6',
  madhab: 'standard',
  highLatitudeStrategy: 'none',
  offsets: { Fajr: 0, Dhuhr: 0, Asr: 0, Maghrib: 0, Isha: 0 },
}

export interface PrayerTimeEntry {
  prayer: PrayerName
  baseInstant: string
  effectiveInstant: string
  offsetMinutes: number
}

export interface PrayerDaySchedule {
  serviceLocalDate: string
  times: readonly PrayerTimeEntry[]
}

export interface PrayerScheduleSnapshot {
  serviceLocalDate: string
  locationProfileId: string
  timeZone: string
  methodSignature: string
  revision: string
  calculatedAt: string
  days: readonly PrayerDaySchedule[]
}

export interface NextPrayer extends PrayerTimeEntry {
  serviceLocalDate: string
}

export const taskbarReminderLanguages = ['bn', 'ar'] as const
export const taskbarReminderIntervals = [0, 15, 30, 60, 120, 240, 1440] as const
export const reminderUiLanguages = ['en', 'bn'] as const

export const reminderItemLimits = { items: 100, text: 200, label: 60, libraryText: 1000, libraryLabel: 120, id: 40 } as const
export const prayerItemId = 'prayer-next'

/**
 * A bundled verse (by catalog id), the live prayer countdown, the user's own message
 * (shown exactly as typed), or an item copied from the Noor server library (its id is
 * the server id; text and reference are kept so it works offline).
 */
export const reminderItemSchema = z.object({
  id: z.string().min(1).max(reminderItemLimits.id),
  kind: z.enum(['verse', 'custom', 'prayer', 'library']),
  text: z.string().max(reminderItemLimits.libraryText),
  label: z.string().max(reminderItemLimits.libraryLabel),
  enabled: z.boolean(),
  favorite: z.boolean().default(false),
  // Monitor id this message is limited to; empty = every screen.
  screen: z.string().max(200).default(''),
}).superRefine((item, context) => {
  if (item.kind === 'library') return
  if ([...item.text].length > reminderItemLimits.text) context.addIssue({ code: 'custom', path: ['text'], message: 'Too long' })
  if ([...item.label].length > reminderItemLimits.label) context.addIssue({ code: 'custom', path: ['label'], message: 'Too long' })
})

export type ReminderItem = z.infer<typeof reminderItemSchema>

/** Days and hours when the reminder may show. `days[0]` is Sunday; start after end means overnight. */
export const reminderScheduleSchema = z.object({
  enabled: z.boolean().default(false),
  days: z.array(z.boolean()).length(7).default([true, true, true, true, true, true, true]),
  startMinute: z.number().int().min(0).max(1439).default(8 * 60),
  endMinute: z.number().int().min(0).max(1439).default(22 * 60),
})

export type ReminderSchedule = z.infer<typeof reminderScheduleSchema>

export const defaultReminderSchedule: ReminderSchedule = {
  enabled: false,
  days: [true, true, true, true, true, true, true],
  startMinute: 8 * 60,
  endMinute: 22 * 60,
}

export const taskbarReminderSchema = z.object({
  shown: z.boolean(),
  language: z.enum(taskbarReminderLanguages),
  intervalMinutes: z.union([z.literal(0), z.literal(15), z.literal(30), z.literal(60), z.literal(120), z.literal(240), z.literal(1440)]),
  paused: z.boolean(),
  currentItemId: z.string().max(reminderItemLimits.id),
  lastChangedAt: z.number().int().nonnegative(),
  // "all" taskbars, the "primary" one, or one monitor's stable id.
  monitor: z.string().min(1).max(200).default('all'),
  // The native app always sends the full ordered list; browser previews have none.
  items: z.array(reminderItemSchema).max(reminderItemLimits.items).default([]),
  uiLanguage: z.enum(reminderUiLanguages).default('en'),
  shuffle: z.boolean().default(false),
  favoritesOnly: z.boolean().default(false),
  // Native-owned: the UI reads it but never writes it.
  snoozedUntil: z.number().int().nonnegative().default(0),
  schedule: reminderScheduleSchema.default(defaultReminderSchedule),
  tipDismissed: z.boolean().default(false),
})

export type TaskbarReminderSettings = z.infer<typeof taskbarReminderSchema>

export const defaultTaskbarReminder: TaskbarReminderSettings = {
  shown: true,
  language: 'bn',
  intervalMinutes: 60,
  paused: false,
  currentItemId: '',
  lastChangedAt: 0,
  monitor: 'all',
  items: [],
  uiLanguage: 'en',
  shuffle: false,
  favoritesOnly: false,
  snoozedUntil: 0,
  schedule: defaultReminderSchedule,
  tipDismissed: false,
}

export const appSettingsSchema = z.object({
  schemaVersion: z.literal(1),
  onboardingSeen: z.boolean(),
  clockFormat: z.enum(['12h', '24h']),
  closeToTray: z.boolean(),
  launchAtSignIn: z.boolean().default(false),
  location: locationProfileSchema.nullable().default(null),
  prayer: prayerSettingsSchema.default(defaultPrayerSettings),
  audio: z.object({
    masterEnabled: z.boolean(),
    appVolume: z.number().min(0).max(1),
    selectedAudioId: z.literal('beautiful-adhan-adam-synagda').default('beautiful-adhan-adam-synagda'),
    perPrayerEnabled: z.record(z.enum(prayerNames), z.boolean()),
  }),
  widget: z.object({
    shown: z.boolean(),
    opacity: z.number().min(0.5).max(1),
    alwaysOnTop: z.boolean(),
    showSeconds: z.boolean(),
    clockZone: z.enum(['prayer_location', 'pc_local']),
  }),
  taskbarReminder: taskbarReminderSchema.default(defaultTaskbarReminder),
})

export type AppSettings = z.infer<typeof appSettingsSchema>

export const defaultSettings: AppSettings = {
  schemaVersion: 1,
  onboardingSeen: false,
  clockFormat: '12h',
  closeToTray: true,
  launchAtSignIn: false,
  location: null,
  prayer: defaultPrayerSettings,
  audio: {
    masterEnabled: false,
    appVolume: 0.8,
    selectedAudioId: 'beautiful-adhan-adam-synagda',
    perPrayerEnabled: { Fajr: false, Dhuhr: false, Asr: false, Maghrib: false, Isha: false },
  },
  widget: {
    shown: true,
    opacity: 0.96,
    alwaysOnTop: false,
    showSeconds: true,
    clockZone: 'prayer_location',
  },
  taskbarReminder: defaultTaskbarReminder,
}
