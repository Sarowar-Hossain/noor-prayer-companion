import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useReminderText } from '@/hooks/use-reminder-text'
import { buildDiagnosticsReport } from '@/lib/reminder'
import { isNativeApp, loadReminderDiagnostics, openReminderLog, openTaskbarSettings, type ReminderDiagnostics, type ReminderStatus } from '@/services/native'

export function HelpPanel({ status }: { status: ReminderStatus | null }) {
  const { t } = useReminderText()
  const [diagnostics, setDiagnostics] = useState<ReminderDiagnostics | null>(null)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const native = isNativeApp()

  useEffect(() => {
    if (!native) return
    let active = true
    const refresh = () => { loadReminderDiagnostics().then(next => { if (active) setDiagnostics(next) }).catch(() => {}) }
    refresh()
    const timer = window.setInterval(refresh, 5000)
    return () => { active = false; window.clearInterval(timer) }
  }, [native])

  const copy = async () => {
    if (!diagnostics) return
    try {
      await navigator.clipboard.writeText(buildDiagnosticsReport(diagnostics, status))
      setCopyState('copied')
    } catch {
      setCopyState('failed')
    }
    window.setTimeout(() => setCopyState('idle'), 2000)
  }

  return <div className="reminder-panel">
    <h3 className="reminder-subheading">{t.helpHeading}</h3>
    <p className="reminder-settings-intro">{t.helpIntro}</p>
    <div className="reminder-quick-actions">
      <Button variant="outline" disabled={!native} onClick={() => { void openTaskbarSettings() }}>{t.helpOpenTaskbar}</Button>
      <Button variant="outline" disabled={!native} onClick={() => { void openReminderLog() }}>{t.helpOpenLog}</Button>
      <Button variant="outline" disabled={!diagnostics} onClick={() => { void copy() }}>{copyState === 'copied' ? t.copied : copyState === 'failed' ? t.copyFailed : t.copyReport}</Button>
    </div>
    {!native && <p className="form-note" role="status">{t.diagNativeOnly}</p>}
    {native && !diagnostics && <p className="form-note" role="status">{t.diagLoading}</p>}
    {diagnostics && <>
      <dl className="reminder-diag-facts">
        <div><dt>{t.diagWindows}</dt><dd>{diagnostics.windowsBuild}</dd></div>
        <div><dt>{t.diagApp}</dt><dd>{diagnostics.appVersion}</dd></div>
        <div><dt>{t.diagLog}</dt><dd className="reminder-diag-path">{diagnostics.logPath}</dd></div>
      </dl>
      <div className="reminder-diag-scroll"><table className="reminder-diag-table">
        <thead><tr><th scope="col">{t.diagScreen}</th><th scope="col">{t.diagTaskbar}</th><th scope="col">{t.diagDpi}</th><th scope="col">{t.diagAutoHide}</th><th scope="col">{t.diagPlace}</th><th scope="col">{t.diagReason}</th></tr></thead>
        <tbody>{diagnostics.monitors.map(monitor => <tr key={monitor.id}>
          <th scope="row">{monitor.label}</th>
          <td>{monitor.taskbar.right - monitor.taskbar.left}×{monitor.taskbar.bottom - monitor.taskbar.top}</td>
          <td>{monitor.dpi}</td>
          <td>{monitor.autoHide ? t.yes : t.no}</td>
          <td>{monitor.slot === 'left' ? t.slotLeft : monitor.slot === 'right' ? t.slotRight : t.slotNone}</td>
          <td>{monitor.reason ?? t.visibleOk}</td>
        </tr>)}</tbody>
      </table></div>
    </>}
  </div>
}
