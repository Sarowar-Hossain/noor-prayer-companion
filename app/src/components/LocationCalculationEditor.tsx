import { useState, type FormEvent } from 'react'
import { Check, RotateCcw } from 'lucide-react'
import { CalculationFields } from '@/components/CalculationFields'
import { LocationFields } from '@/components/LocationFields'
import { SchedulePreview } from '@/components/SchedulePreview'
import { Button } from '@/components/ui/button'
import { Temporal } from '@/services/prayer/temporal'
import { createScheduleSnapshot } from '@/services/prayer/prayerEngine'
import { defaultPrayerSettings, type LocationProfile, type PrayerSettings } from '@/types/settings'

type LocationCalculationEditorProps = {
  initialLocation: LocationProfile | null
  initialPrayer: PrayerSettings
  onApply: (location: LocationProfile, prayer: PrayerSettings) => void
}

export function LocationCalculationEditor({ initialLocation, initialPrayer, onApply }: LocationCalculationEditorProps) {
  const [location, setLocation] = useState<LocationProfile | null>(initialLocation)
  const [locationError, setLocationError] = useState<string | null>(null)
  const [prayer, setPrayer] = useState<PrayerSettings>(initialPrayer)
  const [applyError, setApplyError] = useState<string | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const hasOffsets = Object.values(prayer.offsets).some(offset => offset !== 0)

  const apply = (event: FormEvent) => {
    event.preventDefault()
    if (!location) {
      setApplyError(locationError ?? 'Choose a valid prayer location before applying.')
      return
    }
    try {
      createScheduleSnapshot(location, prayer, Temporal.Now.instant())
      setApplyError(null)
      onApply(location, prayer)
    } catch (caught) {
      setApplyError(caught instanceof Error ? caught.message : 'Prayer times could not be calculated for these settings.')
    }
  }

  return <form className="location-editor" onSubmit={apply}>
    <section className="panel editor-section"><div className="editor-section-heading"><div><p className="eyebrow">PRAYER LOCATION</p><h2>Choose manually, fully offline</h2></div><span>No background tracking</span></div><LocationFields initialLocation={initialLocation} onChange={(next, error) => { setLocation(next); setLocationError(error); setApplyError(null) }} /></section>
    <section className="panel editor-section"><div className="editor-section-heading"><div><p className="eyebrow">CALCULATION RULES</p><h2>Review method and adjustments</h2></div><span>Suggested, editable</span></div><CalculationFields value={prayer} onChange={value => { setPrayer(value); setApplyError(null) }} /></section>
    <SchedulePreview location={location} prayer={prayer} locationError={locationError} />
    {applyError && <div className="form-error" role="alert">{applyError}</div>}
    <div className="editor-actions">
      <div>{hasOffsets && !confirmReset && <Button type="button" variant="outline" onClick={() => setConfirmReset(true)}><RotateCcw aria-hidden="true" /> Reset all adjustments</Button>}{confirmReset && <div className="reset-confirmation" role="alert"><span>Reset every prayer offset to zero?</span><Button type="button" variant="outline" onClick={() => setConfirmReset(false)}>Cancel</Button><Button type="button" onClick={() => { setPrayer(current => ({ ...current, offsets: { ...defaultPrayerSettings.offsets } })); setConfirmReset(false) }}>Reset offsets</Button></div>}</div>
      <Button type="submit" disabled={!location}><Check aria-hidden="true" /> Apply location & calculation</Button>
    </div>
  </form>
}
