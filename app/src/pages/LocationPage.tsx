import { LocationCalculationEditor } from '@/components/LocationCalculationEditor'
import { PageHeader } from '@/components/PageHeader'
import { useSettings } from '@/context/settingsStore'
import { prayerMethodSignature } from '@/services/prayer/prayerEngine'
import type { LocationProfile, PrayerSettings } from '@/types/settings'

export function LocationPage() {
  const { settings, updateSettings } = useSettings()
  const editorRevision = `${settings.location?.updatedAt ?? 'unconfigured'}|${prayerMethodSignature(settings.prayer)}`
  const apply = (location: LocationProfile, prayer: PrayerSettings) => {
    updateSettings(current => ({ ...current, location, prayer }))
  }
  return <>
    <PageHeader eyebrow="ACCURACY STARTS HERE" title="Location & Calculation" description="Set the place and rules used to calculate every prayer time. Changes preview first and apply together." />
    <LocationCalculationEditor key={editorRevision} initialLocation={settings.location} initialPrayer={settings.prayer} onApply={apply} />
  </>
}
