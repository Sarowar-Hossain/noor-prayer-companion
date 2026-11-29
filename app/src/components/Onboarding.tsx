import { useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, AudioLines, Check, CircleStop, Clock3, MapPin, Monitor, Play, ShieldCheck } from 'lucide-react'
import { CalculationFields } from '@/components/CalculationFields'
import { LocationFields } from '@/components/LocationFields'
import { SchedulePreview } from '@/components/SchedulePreview'
import { WidgetSurface } from '@/components/WidgetSurface'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { useAudio } from '@/context/audioStore'
import { useSettings } from '@/context/settingsStore'
import { Temporal } from '@/services/prayer/temporal'
import { createScheduleSnapshot } from '@/services/prayer/prayerEngine'
import type { LocationProfile } from '@/types/settings'

const steps = ['Welcome', 'Location', 'Prayer settings', 'Adhan', 'Widget']

type OnboardingProps = { open: boolean; onOpenChange: (open: boolean) => void }

export function Onboarding({ open, onOpenChange }: OnboardingProps) {
  const { settings, updateSettings } = useSettings()
  const { status: audioStatus, error: audioError, preview, stop } = useAudio()
  const [step, setStep] = useState(0)
  const [draftLocation, setDraftLocation] = useState<LocationProfile | null>(settings.location)
  const [locationError, setLocationError] = useState<string | null>(null)
  const [draftPrayer, setDraftPrayer] = useState(settings.prayer)
  const scheduleError = useMemo(() => {
    if (!draftLocation) return locationError ?? 'Choose a valid prayer location.'
    try {
      createScheduleSnapshot(draftLocation, draftPrayer, Temporal.Now.instant())
      return null
    } catch (caught) {
      return caught instanceof Error ? caught.message : 'Prayer times could not be calculated for these settings.'
    }
  }, [draftLocation, draftPrayer, locationError])
  const changeOpen = (nextOpen: boolean) => {
    if (!nextOpen && audioStatus.source === 'preview') void stop()
    onOpenChange(nextOpen)
  }
  const changeStep = (nextStep: number) => {
    if (step === 3 && nextStep !== 3 && audioStatus.source === 'preview') void stop()
    setStep(nextStep)
  }
  const finish = () => {
    if (!draftLocation || scheduleError) return
    updateSettings(current => ({ ...current, onboardingSeen: true, location: draftLocation, prayer: draftPrayer }))
    changeOpen(false)
  }
  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogContent className="onboarding sm:max-w-[760px]" showCloseButton={step === 0}>
      <div className="setup-progress" aria-label={`Setup step ${step + 1} of ${steps.length}`}>
        <span>STEP {step + 1} OF {steps.length}</span><div>{steps.map((label, index) => <span key={label} className={index <= step ? 'complete' : ''} aria-hidden="true" />)}</div>
      </div>
      {step === 0 && <>
        <DialogHeader><span className="setup-icon"><ShieldCheck /></span><DialogTitle>Welcome to Noor</DialogTitle><DialogDescription>A quiet, private prayer companion for your Windows desktop.</DialogDescription></DialogHeader>
        <div className="setup-note"><ShieldCheck /><p>Your location, prayer times and preferences stay on this PC. Your account keeps only your taskbar messages and list. Manual location setup works without a network request.</p></div>
        <p className="setup-copy">We’ll walk through location, calculation, adhan, and your desktop widget. Prayer times stay hidden until location and calculation are confirmed.</p>
      </>}
      {step === 1 && <>
        <DialogHeader><span className="setup-icon"><MapPin /></span><DialogTitle>Your prayer location</DialogTitle><DialogDescription>Choose an offline city or enter coordinates and the IANA time zone used for prayer.</DialogDescription></DialogHeader>
        <LocationFields initialLocation={settings.location} onChange={(location, error) => { setDraftLocation(location); setLocationError(error) }} />
        {locationError && <p className="form-error" role="alert">{locationError}</p>}
      </>}
      {step === 2 && <>
        <DialogHeader><span className="setup-icon"><Clock3 /></span><DialogTitle>Review prayer settings</DialogTitle><DialogDescription>Match the calculation approach you follow and compare all five preview times.</DialogDescription></DialogHeader>
        <CalculationFields value={draftPrayer} onChange={setDraftPrayer} />
        <SchedulePreview location={draftLocation} prayer={draftPrayer} locationError={locationError} />
      </>}
      {step === 3 && <>
        <DialogHeader><span className="setup-icon"><AudioLines /></span><DialogTitle>Adhan, on your terms</DialogTitle><DialogDescription>Automatic audio is optional and remains off unless you enable it.</DialogDescription></DialogHeader>
        <div className="setup-toggle"><div><strong>Enable automatic adhan</strong><p>Use the bundled CC0 recitation for eligible prayers while Noor is running and Windows is awake.</p></div><Switch aria-label="Enable automatic adhan during setup" checked={settings.audio.masterEnabled} onCheckedChange={masterEnabled => updateSettings(current => ({ ...current, audio: { ...current.audio, masterEnabled } }))} /></div>
        <div className="setup-audio-test">
          <label htmlFor="setup-volume"><strong>Test the bundled recitation</strong><small>{Math.round(settings.audio.appVolume * 100)}% volume · Preview does not mark a prayer as played.</small></label>
          <input id="setup-volume" aria-label="Setup test volume" className="range" type="range" min="0" max="100" value={Math.round(settings.audio.appVolume * 100)} onChange={event => updateSettings(current => ({ ...current, audio: { ...current.audio, appVolume: Number(event.target.value) / 100 } }))} />
          <div className="setup-audio-actions">
            <Button variant="outline" onClick={() => void preview()} disabled={audioStatus.source === 'scheduled'}><Play aria-hidden="true" />Play Test</Button>
            <Button variant="outline" onClick={() => void stop()} disabled={audioStatus.source !== 'preview'}><CircleStop aria-hidden="true" />Stop Preview</Button>
          </div>
          {audioError && <p className="form-error" role="alert">{audioError}</p>}
        </div>
      </>}
      {step === 4 && <>
        <DialogHeader><span className="setup-icon"><Monitor /></span><DialogTitle>Your desktop companion</DialogTitle><DialogDescription>Preview your reviewed schedule before saving the widget preference.</DialogDescription></DialogHeader>
        <div className="setup-toggle"><div><strong>Show desktop widget</strong><small>Display all five prayer times, the next prayer, and audio controls.</small></div><Switch aria-label="Show widget during setup" checked={settings.widget.shown} onCheckedChange={shown => updateSettings(current => ({ ...current, widget: { ...current.widget, shown } }))} /></div>
        <div className="setup-widget-preview"><WidgetSurface draftLocation={draftLocation} draftPrayer={draftPrayer} /></div>
        <div className="setup-note"><Check /><p>When you finish, your reviewed location, calculation rules, and preferences will be saved locally. The dashboard will use the same offline schedule.</p></div>
      </>}
      <div className="setup-actions">
        {step > 0 && <Button variant="outline" onClick={() => changeStep(step - 1)}><ArrowLeft /> Back</Button>}
        {step < steps.length - 1
          ? <Button disabled={(step === 1 && !draftLocation) || (step === 2 && Boolean(scheduleError))} onClick={() => changeStep(step + 1)}>{step === 0 ? 'Get started' : 'Continue'} <ArrowRight /></Button>
          : <Button disabled={!draftLocation || Boolean(scheduleError)} onClick={finish}>Finish setup <Check /></Button>}
      </div>
    </DialogContent>
  </Dialog>
}
