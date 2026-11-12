import { CircleStop, Play, Speaker, Volume2, VolumeX } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useAudio } from '@/context/audioStore'
import { useSettings } from '@/context/settingsStore'
import { formatPrayerTime } from '@/services/prayer/prayerEngine'
import { prayerNames } from '@/types/settings'

export function AudioPage() {
  const { settings, updateSettings } = useSettings()
  const { status, error, native, preview, stop } = useAudio()
  const playing = status.playbackState === 'playing'
  const enabledCount = prayerNames.filter(name => settings.audio.perPrayerEnabled[name]).length
  const statusTitle = playing
    ? status.source === 'scheduled' ? `Now: ${status.prayer ?? 'Adhan'}` : `Testing ${status.prayer ?? 'the bundled adhan'}`
    : settings.audio.masterEnabled ? 'Automatic adhan is enabled' : 'Automatic adhan is muted'
  const statusDetail = playing
    ? status.source === 'scheduled' ? 'Scheduled playback has claimed this prayer occurrence.' : 'Preview only — prayer schedules and deduplication are unchanged.'
    : status.nextTrigger && settings.location
      ? `Next eligible adhan: ${status.nextTrigger.prayer} at ${formatPrayerTime(status.nextTrigger.effectiveInstant, settings.location.timeZone, settings.clockFormat)}`
      : settings.audio.masterEnabled && enabledCount === 0 ? 'Enable at least one prayer below.' : 'No audio is playing.'

  return <>
    <PageHeader eyebrow="SOUND & SCHEDULING" title="Adhan & Audio" description="Choose when Noor may play adhan. Automatic audio is off until you opt in." />
    <section className="panel settings-panel" aria-label="Automatic adhan controls">
      <div className="setting-row"><div className="setting-label"><span className="setting-icon">{settings.audio.masterEnabled ? <Volume2 /> : <VolumeX />}</span><span><strong>Automatic adhan</strong><small>Allow scheduled adhan while your PC is awake and Noor is running</small></span></div><Switch aria-label="Automatic adhan" checked={settings.audio.masterEnabled} onCheckedChange={masterEnabled => updateSettings(current => ({ ...current, audio: { ...current.audio, masterEnabled } }))} /></div>
      <div className={`audio-status-banner ${error ? 'has-error' : ''}`} role={error ? 'alert' : 'status'}>
        <div><strong>{error ? 'Audio needs attention' : statusTitle}</strong><small>{error ?? statusDetail}</small></div>
        <div className="audio-test-actions"><Button variant="outline" onClick={() => void preview()} disabled={status.source === 'scheduled'}><Play aria-hidden="true" />Play Test</Button><Button variant="outline" onClick={() => void stop()} disabled={!playing}><CircleStop aria-hidden="true" />Stop</Button></div>
      </div>
      {!native && <p className="audio-browser-note">Browser mode supports preview controls only. The native Windows process owns scheduled playback.</p>}
    </section>

    <section className="panel settings-panel">
      <div className="panel-heading"><div><p className="eyebrow">PER PRAYER</p><h2>Prayer controls</h2></div><span>{enabledCount} of 5 enabled</span></div>
      {prayerNames.map(name => <div className="setting-row prayer-audio-row" key={name}><div><strong>{name}</strong><small>Beautiful Adhan · configured effective time</small></div><div className="prayer-audio-actions"><Button variant="ghost" aria-label={`Preview ${name}`} onClick={() => void preview(name)} disabled={status.source === 'scheduled'}><Play aria-hidden="true" />Preview</Button><Switch aria-label={`${name} adhan`} checked={settings.audio.perPrayerEnabled[name]} onCheckedChange={enabled => updateSettings(current => ({ ...current, audio: { ...current.audio, perPrayerEnabled: { ...current.audio.perPrayerEnabled, [name]: enabled } } }))} /></div></div>)}
    </section>

    <section className="panel settings-panel">
      <div className="panel-heading"><div><p className="eyebrow">BUNDLED & OFFLINE</p><h2>Audio</h2></div></div>
      <div className="setting-row"><label htmlFor="audio-voice"><strong>Recitation</strong><small>Beautiful Adhan · Adam-synagda · CC0 1.0</small></label><select id="audio-voice" className="form-control audio-voice-select" value={settings.audio.selectedAudioId} onChange={event => updateSettings(current => ({ ...current, audio: { ...current.audio, selectedAudioId: event.target.value as typeof current.audio.selectedAudioId } }))}><option value="beautiful-adhan-adam-synagda">Beautiful Adhan — Adam-synagda</option></select></div>
      <div className="setting-row"><label htmlFor="volume"><strong>Adhan volume</strong><small>{Math.round(settings.audio.appVolume * 100)}% · Noor does not change Windows volume</small></label><input id="volume" aria-label="Adhan volume" className="range" type="range" min="0" max="100" value={Math.round(settings.audio.appVolume * 100)} onChange={event => updateSettings(current => ({ ...current, audio: { ...current.audio, appVolume: Number(event.target.value) / 100 } }))} /></div>
      <div className="setting-row"><div className="setting-label"><span className="setting-icon"><Speaker /></span><span><strong>System default output</strong><small>Windows chooses the active playback device</small></span></div></div>
      <p className="audio-license">Source: Wikimedia Commons, “Beautiful adhan.ogg”, own work by Adam-synagda. Dedicated to the public domain under CC0 1.0; bundled locally as an unmodified-recitation PCM conversion. No audio is downloaded at runtime.</p>
    </section>

    <section className="panel settings-panel">
      <div className="panel-heading"><div><p className="eyebrow">QUIET CONTROLS & DIAGNOSTICS</p><h2>Playback state</h2></div></div>
      <div className="setting-row"><div><strong>{settings.audio.masterEnabled ? 'No timed pause is active' : 'Muted until manually unmuted'}</strong><small>Muting stops current audio immediately and prevents future scheduled playback.</small></div></div>
      <div className="audio-diagnostics"><span>Scheduler<strong>{native ? status.scheduleReady ? 'Current schedule received' : 'Waiting for a valid schedule' : 'Native Windows app only'}</strong></span><span>Last event<strong>{status.lastEvent ? `${status.lastEvent.prayer} · ${status.lastEvent.status}` : 'No prayer events yet'}</strong></span></div>
    </section>
    <p className="inline-notice">Adhan requires an awake PC, a running Noor process, and an available output. Sleep, hibernation, shutdown, and unavailable audio devices are not guaranteed. Previewing never marks a prayer as played.</p>
  </>
}
