import { useMemo } from 'react'
import { Temporal } from '@/services/prayer/temporal'
import { createScheduleSnapshotForDate, dateKeyInZone } from '@/services/prayer/prayerEngine'
import type { LocationProfile, PrayerScheduleSnapshot, PrayerSettings } from '@/types/settings'

export function usePrayerSchedule(
  location: LocationProfile | null,
  prayer: PrayerSettings,
  now: Temporal.Instant,
): { snapshot: PrayerScheduleSnapshot | null; error: string | null } {
  let serviceDate: string | null = null
  let dateError: string | null = null
  if (location) {
    try {
      serviceDate = dateKeyInZone(now, location.timeZone)
    } catch (caught) {
      dateError = caught instanceof Error ? caught.message : 'The prayer location time zone is invalid.'
    }
  }
  return useMemo(() => {
    if (!location) return { snapshot: null, error: null }
    if (!serviceDate || dateError) return { snapshot: null, error: dateError ?? 'The service-local date is unavailable.' }
    try {
      return {
        snapshot: createScheduleSnapshotForDate(location, prayer, serviceDate, Temporal.Now.instant()),
        error: null,
      }
    } catch (caught) {
      return {
        snapshot: null,
        error: caught instanceof Error ? caught.message : 'Prayer times could not be calculated for these settings.',
      }
    }
  }, [dateError, location, prayer, serviceDate])
}
