import { Temporal } from '@/services/prayer/temporal'
import { createScheduleSnapshot, formatPrayerTime } from '@/services/prayer/prayerEngine'
import { useSettings } from '@/context/settingsStore'
import type { LocationProfile, PrayerScheduleSnapshot, PrayerSettings } from '@/types/settings'

type SchedulePreviewProps = {
  location: LocationProfile | null
  prayer: PrayerSettings
  locationError?: string | null
}

export function SchedulePreview({ location, prayer, locationError }: SchedulePreviewProps) {
  const { settings } = useSettings()
  let snapshot: PrayerScheduleSnapshot | null = null
  let error = locationError ?? null
  if (location && !error) {
    try {
      snapshot = createScheduleSnapshot(location, prayer, Temporal.Now.instant())
    } catch (caught) {
      error = caught instanceof Error ? caught.message : 'Prayer times could not be calculated for these settings.'
    }
  } else if (!error) {
    error = 'Select a city or enter valid coordinates to preview prayer times.'
  }
  if (error || !snapshot) return <div className="schedule-preview schedule-preview-empty" role={locationError ? 'alert' : 'status'}><h3>Today&apos;s calculation preview</h3><p>{error}</p></div>

  const day = snapshot.days.find(item => item.serviceLocalDate === snapshot!.serviceLocalDate)!
  return <div className="schedule-preview">
    <div className="preview-heading"><div><h3>Today&apos;s calculation preview</h3><p>{day.serviceLocalDate} · {snapshot.timeZone}</p></div><span>Offline</span></div>
    <div className="schedule-table-wrap"><table className="schedule-table"><caption>Calculated preview — subject to settings changes</caption><thead><tr><th scope="col">Prayer</th><th scope="col">Calculated</th><th scope="col">Adjustment</th><th scope="col">Effective</th><th scope="col">Audio</th></tr></thead><tbody>{day.times.map(time => <tr key={time.prayer}><th scope="row">{time.prayer}</th><td>{formatPrayerTime(time.baseInstant, snapshot!.timeZone, settings.clockFormat)}</td><td>{time.offsetMinutes > 0 ? '+' : ''}{time.offsetMinutes} min</td><td><strong>{formatPrayerTime(time.effectiveInstant, snapshot!.timeZone, settings.clockFormat)}</strong></td><td>{settings.audio.masterEnabled && settings.audio.perPrayerEnabled[time.prayer] ? 'Enabled' : 'Off'}</td></tr>)}</tbody></table></div>
    <p className="preview-disclaimer">Mathematically calculated times may differ from your mosque. Review them before enabling automatic adhan in a later phase.</p>
  </div>
}
