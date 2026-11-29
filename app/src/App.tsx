import { useEffect, useRef, useState } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router'
import { AppShell } from '@/components/AppShell'
import { Onboarding } from '@/components/Onboarding'
import { useSettings } from '@/context/settingsStore'
import { OverviewPage } from '@/pages/OverviewPage'
import { AudioPage } from '@/pages/AudioPage'
import { LocationPage } from '@/pages/LocationPage'
import { AppearancePage } from '@/pages/AppearancePage'
import { ReminderPage } from '@/pages/ReminderPage'
import { GeneralPage } from '@/pages/GeneralPage'
import { AccountPage } from '@/pages/AccountPage'
import { SignInPage } from '@/pages/SignInPage'
import { useAccount } from '@/hooks/use-account'
import { useReminderSync } from '@/hooks/use-reminder-sync'

export default function App() {
  const account = useAccount()
  if (account.status === 'loading') return <div className="app-loading" role="status">Loading your account…</div>
  if (account.status === 'signed-out') return <SignInPage notice={account.reason} />
  return <Dashboard />
}

function Dashboard() {
  useReminderSync()
  const { settings, recoveredFromCorruption, persistenceError } = useSettings()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [setupOpen, setSetupOpen] = useState(!settings.onboardingSeen)
  const [setupSession, setSetupSession] = useState(0)
  const setupInvokerRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!window.__TAURI__) return
    let active = true
    let unlisten: (() => void) | undefined
    window.__TAURI__.event.listen<string>('noor:navigate', event => {
      if (active) navigate(event.payload)
    }).then(dispose => { if (active) unlisten = dispose; else dispose() })
    return () => { active = false; unlisten?.() }
  }, [navigate])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])

  const openSetup = () => {
    setupInvokerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setSetupSession(current => current + 1)
    setSetupOpen(true)
  }
  const changeSetupOpen = (open: boolean) => {
    setSetupOpen(open)
    if (!open) requestAnimationFrame(() => setupInvokerRef.current?.focus())
  }
  return <>
    <AppShell>
      {recoveredFromCorruption && <div className="recovery-notice" role="status">Saved preferences could not be read. Safe defaults were restored; your previous settings were not applied.</div>}
      {persistenceError && <div className="recovery-notice" role="alert">Settings storage error: {persistenceError}. Your last valid native settings file has not been replaced.</div>}
      <Routes>
        <Route path="/" element={<OverviewPage onSetup={openSetup} />} />
        <Route path="/audio" element={<AudioPage />} />
        <Route path="/location" element={<LocationPage />} />
        <Route path="/appearance" element={<AppearancePage />} />
        <Route path="/reminder" element={<ReminderPage />} />
        <Route path="/settings" element={<GeneralPage onSetup={openSetup} />} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
    <Onboarding key={setupSession} open={setupOpen} onOpenChange={changeSetupOpen} />
  </>
}
