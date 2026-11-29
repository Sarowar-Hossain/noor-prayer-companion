import { useEffect, useState } from 'react'
import { LogOut, RefreshCw, Trash2 } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { UserAvatar } from '@/components/UserAvatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useAccount } from '@/hooks/use-account'
import { syncNow, useSyncStatus } from '@/hooks/use-reminder-sync'
import { hasBengali, shownName } from '@/lib/account-display'
import { accountService, API_URL } from '@/services/account'

type Session = { id: string; current: boolean; lastUsedAt: string; device: { platform: string; name: string; appVersion: string } | null }

const when = (iso: string | number) => new Date(iso).toLocaleString()

export function AccountPage() {
  const account = useAccount()
  const sync = useSyncStatus()
  const [sessions, setSessions] = useState<Session[] | null>(null)
  const [providers, setProviders] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState(account.status === 'signed-in' ? account.account.user.displayName : '')
  const [confirmDelete, setConfirmDelete] = useState('')
  const [busy, setBusy] = useState(false)

  const load = () => {
    accountService.api<{ sessions: Session[] }>('GET', '/v1/me/sessions').then(r => setSessions(r.sessions ?? [])).catch(e => setError(e instanceof Error ? e.message : String(e)))
    accountService.api<{ providers: string[] }>('GET', '/v1/me').then(r => setProviders(r.providers ?? [])).catch(() => {})
  }
  useEffect(load, [])

  if (account.status !== 'signed-in') return null
  const user = account.account.user

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try { await action() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }

  return <>
    <PageHeader eyebrow="ACCOUNT & SYNC" title="Account" description="Your Noor account keeps your taskbar messages and rotation settings in step across your devices." />
    {error && <div className="recovery-notice" role="alert">{error}</div>}

    <section className="panel settings-panel" aria-label="Profile">
      <div className="setting-row"><div className="profile-identity"><UserAvatar user={user} size="lg" /><div><strong dir="auto" lang={hasBengali(shownName(user)) ? 'bn' : undefined}>{shownName(user)}</strong><small dir="ltr">{user.email}</small><small>Signed in with {providers.length ? providers.map(p => p === 'google' ? 'Google' : 'email and password').join(' and ') : '…'} · member since {new Date(user.createdAt).toLocaleDateString()}</small></div></div></div>
      <div className="setting-row"><div><strong>Name</strong><small>Shown only to you</small></div>
        <form className="account-inline" onSubmit={event => { event.preventDefault(); void run(() => accountService.updateProfile({ displayName: name.trim() })) }}>
          <Input aria-label="Name" value={name} maxLength={80} onChange={event => setName(event.target.value)} />
          <Button type="submit" variant="outline" disabled={busy || !name.trim() || name.trim() === user.displayName}>Save</Button>
        </form></div>
      <div className="setting-row"><div><strong>Learn from how I use reminders</strong><small>Off by default. When on, Noor records which messages you open, favourite or skip (with the hour of day) so it can later choose better ones for you. Turning it off deletes what was recorded.</small></div>
        <Switch aria-label="Learn from how I use reminders" checked={user.personalization} disabled={busy} onCheckedChange={personalization => void run(() => accountService.updateProfile({ personalization }))} /></div>
    </section>

    <section className="panel settings-panel" aria-label="Sync">
      <div className="setting-row"><div><strong>Sync</strong><small>
        {sync.state === 'syncing' ? 'Syncing…'
          : sync.state === 'offline' ? 'Offline. Your changes are kept and will sync when Noor can reach its server.'
          : sync.state === 'error' ? `Sync problem: ${sync.message}`
          : sync.lastSyncedAt ? `Up to date · ${when(sync.lastSyncedAt)}` : 'Not synced yet'}
        <br />Server: {API_URL}</small></div>
        <Button variant="outline" onClick={() => syncNow()} disabled={sync.state === 'syncing'}><RefreshCw aria-hidden="true" /> Sync now</Button></div>
    </section>

    <section className="panel settings-panel" aria-label="Signed-in devices">
      <div className="setting-row"><div><strong>Signed-in devices</strong><small>Sign out a device you no longer use.</small></div></div>
      {sessions === null ? <div className="setting-row"><small>Loading…</small></div> : sessions.map(session => (
        <div className="setting-row" key={session.id}><div><strong>{session.device?.name || 'Unknown device'}{session.current ? ' (this PC)' : ''}</strong><small>{session.device?.platform ?? ''} · last active {when(session.lastUsedAt)}</small></div>
          {!session.current && <Button variant="outline" disabled={busy} onClick={() => void run(async () => { await accountService.api('DELETE', `/v1/me/sessions/${session.id}`); load() })}>Sign out</Button>}
        </div>
      ))}
    </section>

    <section className="panel settings-panel" aria-label="Sign out and delete">
      <div className="setting-row"><div><strong>Sign out of this PC</strong><small>Noor will ask you to sign in again. Prayer times and the adhan keep running.</small></div>
        <Button variant="outline" disabled={busy} onClick={() => void run(() => accountService.signOut())}><LogOut aria-hidden="true" /> Sign out</Button></div>
      <div className="setting-row"><div><strong>Delete account</strong><small>Deletes your account and everything stored for it on the server: your messages, list, settings and devices. This cannot be undone. Type DELETE to confirm.</small></div>
        <div className="account-inline">
          <Input aria-label="Type DELETE to confirm" value={confirmDelete} onChange={event => setConfirmDelete(event.target.value)} placeholder="DELETE" />
          <Button variant="destructive" disabled={busy || confirmDelete !== 'DELETE'} onClick={() => void run(() => accountService.deleteAccount())}><Trash2 aria-hidden="true" /> Delete</Button>
        </div></div>
    </section>
  </>
}
