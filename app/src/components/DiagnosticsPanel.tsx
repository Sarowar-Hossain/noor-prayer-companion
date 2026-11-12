import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAudio } from '@/context/audioStore'
import { useSettings } from '@/context/settingsStore'
import { formatPrayerTime } from '@/services/prayer/prayerEngine'

export function DiagnosticsPanel() {
  const { settings } = useSettings()
  const { status, error, native, clearDiagnosticHistory } = useAudio()
  const [confirmClear, setConfirmClear] = useState(false)
  const [clearMessage, setClearMessage] = useState<string | null>(null)
  const timeZone = settings.location?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const nextTrigger = status.nextTrigger && settings.location
    ? `${status.nextTrigger.prayer} · ${formatPrayerTime(status.nextTrigger.effectiveInstant, settings.location.timeZone, settings.clockFormat)}`
    : settings.audio.masterEnabled ? 'No eligible future trigger' : 'Automatic adhan is muted'
  const lastEvent = status.lastEvent
    ? `${status.lastEvent.prayer} · ${status.lastEvent.status} · ${new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(status.lastEvent.updatedAt))}`
    : 'No handled prayer events'

  const clearHistory = async () => {
    setClearMessage(null)
    try {
      const removed = await clearDiagnosticHistory()
      setClearMessage(`${removed} older ${removed === 1 ? 'record' : 'records'} cleared. Current deduplication outcomes were preserved.`)
      setConfirmClear(false)
    } catch {
      // The audio bridge publishes the actionable native error in this panel.
    }
  }

  return <section className="panel settings-panel diagnostics-panel" aria-labelledby="diagnostics-heading">
    <div className="panel-heading"><div><p className="eyebrow">LOCAL DIAGNOSTICS</p><h2 id="diagnostics-heading">Schedule and playback</h2></div><span>{native ? 'Windows app' : 'Browser preview'}</span></div>
    <dl className="diagnostics-grid">
      <div><dt>Configured location</dt><dd>{settings.location?.label ?? 'Not configured'}</dd></div>
      <div><dt>Prayer time zone</dt><dd>{settings.location?.timeZone ?? 'Not configured'}</dd></div>
      <div><dt>Native schedule</dt><dd>{native ? status.scheduleReady ? 'Current schedule received' : 'Waiting for a valid schedule' : 'Available in the Windows app'}</dd></div>
      <div><dt>Next eligible trigger</dt><dd>{nextTrigger}</dd></div>
      <div><dt>Last handled event</dt><dd>{lastEvent}</dd></div>
      <div><dt>Application</dt><dd>Noor 0.1.0 · Settings schema v1</dd></div>
      <div><dt>Prayer engine</dt><dd>adhan@4.4.6 · Temporal 0.5.1</dd></div>
      <div><dt>Audio engine</dt><dd>Rodio 0.21.1 · System default output</dd></div>
    </dl>
    {status.lastEvent?.reason && <p className="diagnostic-reason">Last outcome: {status.lastEvent.reason}</p>}
    {error && <div className="form-error" role="alert">{error} Review your location, calculation, and audio output settings.</div>}
    <div className="diagnostic-history">
      <div><strong>Local event history</strong><p>This summary hides precise coordinates and is never uploaded. Clearing removes older records; outcomes in the active schedule are retained to prevent duplicate adhan.</p></div>
      {!confirmClear ? <Button variant="outline" onClick={() => { setConfirmClear(true); setClearMessage(null) }} disabled={!native || status.playbackState === 'playing'}><Trash2 aria-hidden="true" />Clear older history</Button> : <div className="reset-confirmation" role="alert"><span>Clear older diagnostic records?</span><Button variant="outline" onClick={() => setConfirmClear(false)}>Cancel</Button><Button onClick={() => void clearHistory()}>Confirm clear</Button></div>}
    </div>
    {clearMessage && <p className="diagnostic-success" role="status">{clearMessage}</p>}
    {!native && <p className="diagnostic-help">Run the Windows app to inspect native triggers or clear its local event history.</p>}
  </section>
}
