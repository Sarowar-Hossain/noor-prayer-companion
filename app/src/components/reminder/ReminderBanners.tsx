import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { Button } from '@/components/ui/button'
import { useSettings } from '@/context/settingsStore'
import { useReminderStatus } from '@/hooks/use-reminder-status'
import { useReminderText } from '@/hooks/use-reminder-text'
import { describeReason, isFixableReason } from '@/lib/reminder'
import { isNativeApp } from '@/services/native'

const hiddenDelayMs = 8000

/** Dashboard-wide notices: the reminder is stuck hidden for a fixable reason, and the first-run tip. */
export function ReminderBanners() {
  const { settings, updateSettings } = useSettings()
  const { t } = useReminderText()
  const { pathname } = useLocation()
  const native = isNativeApp()
  const reminder = settings.taskbarReminder
  const status = useReminderStatus(native && reminder.shown)
  const reason = status && !status.visible ? status.hiddenReason : null
  const stuck = reminder.shown && isFixableReason(reason) ? reason : null
  const [confirmed, setConfirmed] = useState<string | null>(null)
  const [dismissed, setDismissed] = useState<string | null>(null)

  useEffect(() => {
    if (!stuck) return
    const timer = window.setTimeout(() => setConfirmed(stuck), hiddenDelayMs)
    return () => { window.clearTimeout(timer); setConfirmed(null) }
  }, [stuck])

  const onReminderPage = pathname === '/reminder'
  const showHidden = native && stuck !== null && confirmed === stuck && dismissed !== stuck && !onReminderPage
  const showTip = native && !reminder.tipDismissed
  const description = describeReason(t, stuck)
  const dismissTip = () => updateSettings(current => ({ ...current, taskbarReminder: { ...current.taskbarReminder, tipDismissed: true } }))

  if (!showHidden && !showTip) return null
  return <div className="reminder-banners">
    {showHidden && <div className="reminder-banner is-warning" role="status">
      <div><strong>{t.bannerTitle}</strong><p>{description?.why}</p></div>
      <div className="reminder-banner-actions">
        <Button asChild variant="outline" size="sm"><Link to="/reminder">{t.bannerOpen}</Link></Button>
        <Button variant="ghost" size="sm" onClick={() => setDismissed(stuck)}>{t.dismiss}</Button>
      </div>
    </div>}
    {showTip && <div className="reminder-banner" role="status">
      <div><strong>{t.tipTitle}</strong><p>{t.tipBody}</p></div>
      <div className="reminder-banner-actions">
        {!onReminderPage && <Button asChild variant="outline" size="sm"><Link to="/reminder">{t.tipOpen}</Link></Button>}
        <Button variant="ghost" size="sm" onClick={dismissTip}>{t.tipGotIt}</Button>
      </div>
    </div>}
  </div>
}
