import { useState } from 'react'
import { Link } from 'react-router'
import { ArrowRight, Clock3, MapPin, Volume2, VolumeX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/PageHeader'
import { Switch } from '@/components/ui/switch'
import { useAudio } from '@/context/audioStore'
import { useSettings } from '@/context/settingsStore'
import { useAccount } from '@/hooks/use-account'
import { useNow } from '@/hooks/use-now'
import { usePrayerSchedule } from '@/hooks/use-prayer-schedule'
import { firstName, hasBengali } from '@/lib/account-display'
import { Temporal } from '@/services/prayer/temporal'
import { findNextPrayer, formatCountdown, formatPrayerTime, formatServiceDate } from '@/services/prayer/prayerEngine'
import { prayerMethodCatalog } from '@/services/prayer/methods'
import { prayerNames, type LocationProfile, type PrayerName } from '@/types/settings'

export function OverviewPage({ onSetup }: { onSetup: () => void }) {
  const { settings } = useSettings()
  return <>
    <Greeting />
    {settings.location ? <ConfiguredOverview location={settings.location} onSetup={onSetup} /> : <UnconfiguredOverview onSetup={onSetup} />}
  </>
}

function Greeting() {
  const account = useAccount()
  if (account.status !== 'signed-in') return null
  const name = firstName(account.account.user)
  return <p className="greeting">Assalamu alaikum, <strong dir="auto" lang={hasBengali(name) ? 'bn' : undefined}>{name}</strong></p>
}

function UnconfiguredOverview({ onSetup }: { onSetup: () => void }) {
  return <>
    <PageHeader eyebrow="YOUR DAILY RHYTHM" title="Overview" description="Your prayer day, at a glance." />
    <section className="setup-hero">
      <div className="setup-hero-copy">
        <span className="status-chip"><MapPin aria-hidden="true" /> Prayer location not set</span>
        <h2>Begin with your city.</h2>
        <p>Choose where you pray and confirm its time zone. Your five daily prayer times will appear here once configured.</p>
        <Button onClick={onSetup}>Set prayer location <ArrowRight aria-hidden="true" /></Button>
      </div>
      <div className="empty-clock" aria-label="Clock will use prayer location after setup"><Clock3 aria-hidden="true" /><span>Local time</span><strong>—:—</strong><small>Waiting for location</small></div>
    </section>
    <div className="overview-grid">
      <section className="panel prayer-panel">
        <div className="panel-heading"><div><p className="eyebrow">TODAY</p><h2>Prayer times</h2></div><span>Not configured</span></div>
        <div className="prayer-list">{prayerNames.map(name => <div className="prayer-row" key={name}><span>{name}</span><time>—:—</time></div>)}</div>
      </section>
      <aside className="panel status-panel">
        <p className="eyebrow">APP STATUS</p><h2>Ready for setup</h2>
        <div className="status-line"><MapPin aria-hidden="true" /><span><strong>Location</strong><small>Required for prayer times</small></span></div>
        <div className="status-line"><VolumeX aria-hidden="true" /><span><strong>Adhan is off</strong><small>Enable it after reviewing your schedule</small></span></div>
        <p className="privacy-note">Calculated times may differ from your local mosque. You can review methods and adjustments before enabling adhan.</p>
      </aside>
    </div>
  </>
}

function ConfiguredOverview({ location, onSetup }: { location: LocationProfile; onSetup: () => void }) {
  const { settings, updateSettings } = useSettings()
  const { status: audioStatus, native } = useAudio()
  const now = useNow()
  const { snapshot, error } = usePrayerSchedule(location, settings.prayer, now)
  const [expandedPrayer, setExpandedPrayer] = useState<PrayerName | null>(null)
  if (error || !snapshot) return <>
    <PageHeader eyebrow="CALCULATION NEEDS ATTENTION" title="Overview" description="Your saved location has not been replaced." />
    <section className="panel empty-state" role="alert"><Clock3 aria-hidden="true" /><h2>Prayer times are unavailable</h2><p>{error ?? 'A future prayer could not be found in this schedule window.'}</p><Button asChild><Link to="/location">Review location & calculation <ArrowRight aria-hidden="true" /></Link></Button><Button variant="outline" onClick={onSetup}>Review guided setup</Button></section>
  </>

  const day = snapshot.days.find(item => item.serviceLocalDate === snapshot.serviceLocalDate)!
  const next = findNextPrayer(snapshot, now)
  const method = prayerMethodCatalog.find(item => item.id === settings.prayer.methodId)!
  const clockZone = settings.widget.clockZone === 'pc_local' ? Intl.DateTimeFormat().resolvedOptions().timeZone : location.timeZone
  const tomorrow = Temporal.PlainDate.from(snapshot.serviceLocalDate).add({ days: 1 }).toString()
  const nextDayLabel = next?.serviceLocalDate === snapshot.serviceLocalDate ? 'Today' : next?.serviceLocalDate === tomorrow ? 'Tomorrow' : next?.serviceLocalDate
  const countdown = next ? formatCountdown(next.effectiveInstant, now) : null

  return <>
    <PageHeader eyebrow="YOUR DAILY RHYTHM" title="Overview" description={`${formatServiceDate(now, location.timeZone)} · ${location.label}`} />
    <section className="setup-hero configured-hero">
      <div className="live-clock">
        <span className="status-chip"><Clock3 aria-hidden="true" /> {settings.widget.clockZone === 'pc_local' ? 'Computer local time' : 'Prayer location time'}</span>
        <strong>{formatPrayerTime(now, clockZone, settings.clockFormat, true)}</strong>
        <span>{formatServiceDate(now, clockZone)}</span>
        <small>{clockZone}</small>
      </div>
      {next && countdown ? <div className="next-prayer">
        <span className="eyebrow">UP NEXT · {nextDayLabel?.toUpperCase()}</span>
        <h2>{next.prayer}</h2>
        <strong className="countdown" role="timer" aria-label={`${next.prayer} in ${countdown}`}>{countdown}</strong>
        <p>{nextDayLabel} at {formatPrayerTime(next.effectiveInstant, location.timeZone, settings.clockFormat)} · {method.name}</p>
      </div> : <div className="next-prayer" role="alert"><h2>No upcoming prayer found</h2><p>Review the location and calculation settings.</p></div>}
    </section>
    <div className="overview-grid">
      <section className="panel prayer-panel">
        <div className="panel-heading"><div><p className="eyebrow">TODAY · {snapshot.timeZone}</p><h2>Prayer times</h2></div><span>{snapshot.serviceLocalDate}</span></div>
        <div className="prayer-list">{day.times.map(time => {
          const isNext = next?.serviceLocalDate === day.serviceLocalDate && next.prayer === time.prayer
          const passed = Temporal.Instant.compare(time.effectiveInstant, now) <= 0
          const status = isNext ? 'Next' : passed ? 'Passed' : 'Upcoming'
          const expanded = expandedPrayer === time.prayer
          return <div className={`prayer-entry ${isNext ? 'is-next' : ''}`} key={time.prayer}>
            <button type="button" className="prayer-row prayer-row-button" aria-expanded={expanded} aria-controls={`prayer-detail-${time.prayer}`} onClick={() => setExpandedPrayer(expanded ? null : time.prayer)}><span>{time.prayer}</span><span className="prayer-status">{status}</span><time dateTime={time.effectiveInstant}>{formatPrayerTime(time.effectiveInstant, location.timeZone, settings.clockFormat)}</time></button>
            {expanded && <div className="prayer-detail" id={`prayer-detail-${time.prayer}`}><span>Calculated <strong>{formatPrayerTime(time.baseInstant, location.timeZone, settings.clockFormat)}</strong></span><span>Adjustment <strong>{time.offsetMinutes > 0 ? '+' : ''}{time.offsetMinutes} min</strong></span><span>Effective <strong>{formatPrayerTime(time.effectiveInstant, location.timeZone, settings.clockFormat)}</strong></span></div>}
          </div>
        })}</div>
        <p className="prayer-help">Select a prayer to compare its calculated and effective time. “Passed” only describes the clock, never prayer completion.</p>
      </section>
      <aside className="panel status-panel">
        <p className="eyebrow">SCHEDULE STATUS</p><h2>Calculated offline</h2>
        <div className="status-line"><MapPin aria-hidden="true" /><span><strong>{location.label}</strong><small>{location.timeZone} · {method.name} · {settings.prayer.madhab === 'hanafi' ? 'Hanafi' : 'Standard'} Asr</small></span></div>
        <div className="status-line">{settings.audio.masterEnabled ? <Volume2 aria-hidden="true" /> : <VolumeX aria-hidden="true" />}<span><strong>{audioStatus.playbackState === 'playing' ? `Now: ${audioStatus.prayer ?? 'Adhan'}` : settings.audio.masterEnabled ? 'Adhan enabled' : 'Adhan is off'}</strong><small>{audioStatus.playbackState === 'playing' ? 'Stop is available in Adhan & Audio, the widget, and the tray.' : !native ? 'Browser preview only; the native Windows app owns scheduling.' : audioStatus.nextTrigger ? `Next: ${audioStatus.nextTrigger.prayer} at ${formatPrayerTime(audioStatus.nextTrigger.effectiveInstant, location.timeZone, settings.clockFormat)}` : settings.audio.masterEnabled ? 'Enable a prayer or wait for a valid schedule.' : 'Muted until you enable automatic adhan.'}</small></span><Switch aria-label="Overview automatic adhan" checked={settings.audio.masterEnabled} onCheckedChange={masterEnabled => updateSettings(current => ({ ...current, audio: { ...current.audio, masterEnabled } }))} /></div>
        <Link className="text-link" to="/audio">Review adhan preferences <ArrowRight aria-hidden="true" /></Link>
        <p className="privacy-note">Calculated times may differ from your local mosque. Compare this schedule with a trusted timetable before relying on it.</p>
      </aside>
    </div>
  </>
}
