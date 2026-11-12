import { RotateCcw } from 'lucide-react'
import { DiagnosticsPanel } from '@/components/DiagnosticsPanel'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useSettings } from '@/context/settingsStore'

export function GeneralPage({ onSetup }: { onSetup: () => void }) {
  const { settings, updateSettings } = useSettings()
  return <>
    <PageHeader eyebrow="PREFERENCES & PRIVACY" title="General Settings" description="Control startup behavior, time display, and your local setup." />
    <section className="panel settings-panel">
      <div className="setting-row"><div><strong>Launch Noor at Windows sign-in</strong><small>Starts the tray scheduler and widget for this Windows user · default off</small></div><Switch aria-label="Launch Noor at Windows sign-in" checked={settings.launchAtSignIn} onCheckedChange={launchAtSignIn => updateSettings(current => ({ ...current, launchAtSignIn }))} /></div>
      <div className="setting-row"><div><strong>Close dashboard to tray</strong><small>Keep Noor running in the background when the dashboard closes</small></div><Switch aria-label="Close dashboard to tray" checked={settings.closeToTray} onCheckedChange={closeToTray => updateSettings(current => ({ ...current, closeToTray }))} /></div>
      <div className="setting-row"><div><strong>Use 24-hour clock</strong><small>Change the dashboard's preferred time format</small></div><Switch aria-label="Use 24-hour clock" checked={settings.clockFormat === '24h'} onCheckedChange={enabled => updateSettings(current => ({ ...current, clockFormat: enabled ? '24h' : '12h' }))} /></div>
    </section>
    <DiagnosticsPanel />
    <section className="panel about-panel"><div><p className="eyebrow">LOCAL & PRIVATE</p><h2>No account. No tracking.</h2><p>Settings stay on this device. Noor does not collect analytics or monitor your location in the background.</p></div><Button variant="outline" onClick={onSetup}><RotateCcw aria-hidden="true" /> Review welcome</Button></section>
    <footer className="app-version">Noor Prayer Companion · Release readiness · Schema v1</footer>
  </>
}
