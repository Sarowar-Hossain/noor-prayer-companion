import type { MouseEvent } from 'react'
import { BellOff, CircleStop, CloudSun, EyeOff, LayoutDashboard, MapPin, Moon, MoonStar, MoreHorizontal, Pin, PinOff, Settings2, Sun, Sunrise, Sunset, Volume2 } from 'lucide-react'
import { useAudio } from '@/context/audioStore'
import { useSettings } from '@/context/settingsStore'
import { useNow } from '@/hooks/use-now'
import { usePrayerSchedule } from '@/hooks/use-prayer-schedule'
import { findNextPrayer, formatCountdown, formatPrayerTime } from '@/services/prayer/prayerEngine'
import { isNativeWidget, openDashboard, startNativeWidgetDrag } from '@/services/native'
import type { LocationProfile, PrayerSettings } from '@/types/settings'

const prayerIcons = [Sunrise, Sun, CloudSun, Sunset, Moon]

function widgetDate(instant: Parameters<typeof formatPrayerTime>[0], timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(typeof instant === 'string' ? Date.parse(instant) : instant.epochMilliseconds))
}

type WidgetSurfaceProps = {
  interactive?: boolean
  draftLocation?: LocationProfile | null
  draftPrayer?: PrayerSettings
}

export function WidgetSurface({ interactive = false, draftLocation, draftPrayer }: WidgetSurfaceProps) {
  const { settings, updateSettings } = useSettings()
  const { status: audioStatus, error: audioError, stop } = useAudio()
  const location = draftLocation === undefined ? settings.location : draftLocation
  const now = useNow()
  const { snapshot, error } = usePrayerSchedule(location, draftPrayer ?? settings.prayer, now)
  const computerZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const clockZone = location && settings.widget.clockZone === 'prayer_location' ? location.timeZone : computerZone
  const clockLabel = !location || settings.widget.clockZone === 'pc_local' ? 'Computer local time' : 'Prayer location time'
  const day = snapshot?.days.find(item => item.serviceLocalDate === snapshot.serviceLocalDate)
  const next = snapshot ? findNextPrayer(snapshot, now) : null
  const tomorrow = snapshot ? day && new Date(Date.parse(`${day.serviceLocalDate}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : null
  const nextDayLabel = next?.serviceLocalDate === snapshot?.serviceLocalDate ? 'Today' : next?.serviceLocalDate === tomorrow ? 'Tomorrow' : next?.serviceLocalDate
  const countdown = next ? formatCountdown(next.effectiveInstant, now, settings.widget.showSeconds) : null

  const open = (route: '/' | '/location' | '/appearance' = '/') => { void openDashboard(route) }
  const doubleClickHeader = (event: MouseEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest('button, summary, details')) return
    open()
  }
  const startDrag = (event: MouseEvent<HTMLElement>) => {
    if (!interactive || !isNativeWidget() || event.button !== 0) return
    if ((event.target as HTMLElement).closest('button, summary, details, a, input, select, textarea, [role="button"], [data-no-drag]')) return
    event.preventDefault()
    void startNativeWidgetDrag().catch(error => console.error('Noor widget dragging failed.', error))
  }
  const toggleAudio = () => updateSettings(current => ({ ...current, audio: { ...current.audio, masterEnabled: !current.audio.masterEnabled } }))
  const toggleTop = () => updateSettings(current => ({ ...current, widget: { ...current.widget, alwaysOnTop: !current.widget.alwaysOnTop } }))
  const hide = () => updateSettings(current => ({ ...current, widget: { ...current.widget, shown: false } }))

  return <section className={`widget-surface ${interactive ? 'is-interactive' : 'is-preview'}`} style={{ opacity: settings.widget.opacity }} aria-label="Expanded prayer companion" onMouseDown={startDrag}>
    <header className="widget-header" onDoubleClick={doubleClickHeader}>
      <div className="widget-brand"><MoonStar aria-hidden="true" /><strong>NOOR</strong></div>
      {interactive ? <button className="widget-location-button" onClick={() => open('/location')} aria-label="Change prayer location" title="Change prayer location"><MapPin aria-hidden="true" /><span>{location?.city ?? location?.label ?? 'Set location'}</span></button> : <span className="widget-location-button"><MapPin aria-hidden="true" /><span>{location?.city ?? location?.label ?? 'Set location'}</span></span>}
      {interactive ? <details className="widget-menu"><summary className="widget-icon-button" aria-label="Widget actions"><MoreHorizontal aria-hidden="true" /></summary><div className="widget-menu-popover">
        <button onClick={() => open()}><LayoutDashboard aria-hidden="true" />Open Dashboard</button>
        <button onClick={toggleAudio}>{settings.audio.masterEnabled ? <BellOff aria-hidden="true" /> : <Volume2 aria-hidden="true" />}{settings.audio.masterEnabled ? 'Mute adhan' : 'Unmute adhan'}</button>
        <button onClick={toggleTop}>{settings.widget.alwaysOnTop ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}{settings.widget.alwaysOnTop ? 'Disable always on top' : 'Always on top'}</button>
        <button onClick={() => open('/appearance')}><Settings2 aria-hidden="true" />Widget Settings</button>
        <button onClick={hide}><EyeOff aria-hidden="true" />Hide Widget</button>
      </div></details> : <span className="widget-icon-button" aria-hidden="true"><MoreHorizontal /></span>}
    </header>

    <div className="widget-clock">
      <span>{widgetDate(now, clockZone)}</span>
      <strong>{formatPrayerTime(now, clockZone, settings.clockFormat, settings.widget.showSeconds)}</strong>
      <small title={clockZone}>{clockLabel} · {clockZone}</small>
    </div>

    {!location ? <div className="widget-setup-state"><MoonStar aria-hidden="true" /><h2>Set your prayer location</h2><p>Your clock is ready. Choose a location to calculate all five prayer times offline.</p>{interactive ? <button onClick={() => open('/location')}>Choose location</button> : <span className="widget-setup-button">Choose location</span>}</div> : error || !snapshot || !day ? <div className="widget-setup-state" role="alert"><MapPin aria-hidden="true" /><h2>Prayer times unavailable</h2><p>{error ?? 'The schedule is not ready yet.'}</p>{interactive && <button onClick={() => open('/location')}>Review location</button>}</div> : <>
      {audioStatus.playbackState === 'playing' ? <section className="widget-next widget-playback" aria-label="Audio now playing" role="status">
        <span>{audioStatus.source === 'scheduled' ? 'SCHEDULED ADHAN' : 'AUDIO PREVIEW'}</span>
        <div><h2>Now: {audioStatus.prayer ?? 'Adhan'}</h2><small>Only one audio stream is active</small></div>
        {interactive ? <button className="widget-stop-button" onClick={() => void stop()}><CircleStop aria-hidden="true" />Stop</button> : <span className="widget-stop-button">Stop</span>}
      </section> : <section className="widget-next" aria-label="Next prayer">
        <span>UP NEXT · {nextDayLabel?.toUpperCase()}</span>
        <div><h2>{next?.prayer ?? 'Unavailable'}</h2>{next && <small>{nextDayLabel} at {formatPrayerTime(next.effectiveInstant, location.timeZone, settings.clockFormat)}</small>}</div>
        {countdown && <strong role="timer" aria-label={`${next?.prayer} in ${countdown}`}>{countdown}</strong>}
      </section>}
      <div className="widget-prayer-list" aria-label="Today's five prayer times">{day.times.map((time, index) => {
        const Icon = prayerIcons[index]
        const isNext = next?.serviceLocalDate === day.serviceLocalDate && next.prayer === time.prayer
        const passed = Date.parse(time.effectiveInstant) <= now.epochMilliseconds
        return <div className={`widget-prayer-row ${isNext ? 'is-next' : ''}`} key={time.prayer}><Icon aria-hidden="true" /><span>{time.prayer}</span><small>{isNext ? 'Next' : passed ? 'Passed' : ''}</small><time dateTime={time.effectiveInstant}>{formatPrayerTime(time.effectiveInstant, location.timeZone, settings.clockFormat)}</time></div>
      })}</div>
    </>}

    <footer className="widget-footer"><span title={audioError ?? (audioStatus.playbackState === 'playing' ? 'Stop is available in the widget, dashboard, and tray.' : settings.audio.masterEnabled ? 'Automatic adhan is enabled while Noor is running and Windows is awake.' : 'Automatic adhan is muted.')}>{audioError ? <BellOff aria-hidden="true" /> : audioStatus.playbackState === 'playing' ? <Volume2 aria-hidden="true" /> : settings.audio.masterEnabled ? <Volume2 aria-hidden="true" /> : <BellOff aria-hidden="true" />}{audioError ? 'Audio Unavailable' : audioStatus.playbackState === 'playing' ? `Now: ${audioStatus.prayer ?? 'Adhan'}` : settings.audio.masterEnabled ? 'Adhan Enabled' : 'Adhan Muted'}</span>{interactive ? <button onClick={() => open()} aria-label="Open Noor dashboard" title="Open dashboard"><LayoutDashboard aria-hidden="true" /></button> : <LayoutDashboard aria-hidden="true" />}</footer>
  </section>
}
