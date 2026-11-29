import { useState } from 'react'
import { MonitorUp } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { WidgetSurface } from '@/components/WidgetSurface'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Link } from 'react-router'
import { useSettings } from '@/context/settingsStore'
import { useReminderText } from '@/hooks/use-reminder-text'
import { isNativeApp, resetNativeWidgetPosition } from '@/services/native'

export function AppearancePage() {
  const { settings, updateSettings } = useSettings()
  const { t } = useReminderText()
  const [positionStatus, setPositionStatus] = useState<string | null>(null)
  const resetPosition = async () => {
    try {
      await resetNativeWidgetPosition()
      setPositionStatus('Widget returned to the upper-right of a visible work area.')
    } catch (error) {
      setPositionStatus(error instanceof Error ? error.message : 'Widget position could not be reset.')
    }
  }
  return <>
    <PageHeader eyebrow="YOUR DESKTOP, YOUR SPACE" title="Appearance & Widget" description="Preview the live expanded widget and set its visibility, clock, and placement preferences." />
    <div className="appearance-layout">
      <section className="panel widget-preview-panel"><div className="panel-heading"><div><p className="eyebrow">LIVE PREVIEW</p><h2>Expanded widget</h2></div><span>Real schedule</span></div><div className="widget-preview-frame"><WidgetSurface /></div><p>360 × 560 default. Resize from any edge for compact and horizontal layouts, down to 300 × 260. Drag any non-control area to move the widget between monitors; size and position persist after restart.</p></section>
      <section className="panel settings-panel">
        <div className="setting-row"><div><strong>Show desktop widget</strong><small>Also controls widget visibility when Noor launches</small></div><Switch aria-label="Show desktop widget" checked={settings.widget.shown} onCheckedChange={shown => updateSettings(current => ({ ...current, widget: { ...current.widget, shown } }))} /></div>
        <div className="setting-row"><div><strong>Always on top</strong><small>Keep the widget above ordinary application windows without trapping focus</small></div><Switch aria-label="Always on top" checked={settings.widget.alwaysOnTop} onCheckedChange={alwaysOnTop => updateSettings(current => ({ ...current, widget: { ...current.widget, alwaysOnTop } }))} /></div>
        <div className="setting-row"><div><strong>Show seconds</strong><small>Display seconds in the widget clock and countdown</small></div><Switch aria-label="Show seconds" checked={settings.widget.showSeconds} onCheckedChange={showSeconds => updateSettings(current => ({ ...current, widget: { ...current.widget, showSeconds } }))} /></div>
        <div className="setting-row"><div><strong>Use computer clock</strong><small>Show the PC zone instead of the prayer location zone. Prayer times always stay in the prayer zone.</small></div><Switch aria-label="Use computer clock" checked={settings.widget.clockZone === 'pc_local'} onCheckedChange={enabled => updateSettings(current => ({ ...current, widget: { ...current.widget, clockZone: enabled ? 'pc_local' : 'prayer_location' } }))} /></div>
        <div className="setting-row"><div><strong>Use 24-hour clock</strong><small>Applied consistently to the widget and dashboard</small></div><Switch aria-label="Use 24-hour clock" checked={settings.clockFormat === '24h'} onCheckedChange={enabled => updateSettings(current => ({ ...current, clockFormat: enabled ? '24h' : '12h' }))} /></div>
        <div className="setting-row"><label htmlFor="opacity"><strong>Widget opacity</strong><small>{Math.round(settings.widget.opacity * 100)}%</small></label><input id="opacity" className="range" aria-label="Widget opacity" type="range" min="80" max="100" value={Math.round(settings.widget.opacity * 100)} onChange={event => updateSettings(current => ({ ...current, widget: { ...current.widget, opacity: Number(event.target.value) / 100 } }))} /></div>
        <div className="setting-row widget-position-row"><div><strong>Widget position</strong><small>Bring the widget onto a taskbar-safe visible work area{isNativeApp() ? '' : ' in the native Windows app'}</small></div><Button variant="outline" onClick={() => { void resetPosition() }}><MonitorUp aria-hidden="true" />Reset widget position</Button></div>
        {positionStatus && <p className="form-note" role="status">{positionStatus}</p>}
      </section>
    </div>
    <p className="inline-notice">{t.pointerToReminder} <Link className="reminder-inline-link" to="/reminder">{t.pointerLink}</Link></p>
    <p className="inline-notice">Appearance changes save immediately and synchronize with the native widget. Location and calculation changes still use their explicit Apply action.</p>
  </>
}
