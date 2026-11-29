import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronUp, CircleUserRound, LogOut, RefreshCw } from 'lucide-react'
import { Link, NavLink } from 'react-router'
import { UserAvatar } from '@/components/UserAvatar'
import { useAccount } from '@/hooks/use-account'
import { syncNow, useSyncStatus } from '@/hooks/use-reminder-sync'
import { hasBengali, shownName, syncBadge } from '@/lib/account-display'
import { accountService } from '@/services/account'

/**
 * Bottom of the sidebar: who is signed in and whether the list is in step.
 * The card opens the Account page; the small button beside it opens a menu
 * (Account, Sync now, Sign out).
 */
export function SidebarAccount({ onNavigate }: { onNavigate: () => void }) {
  const account = useAccount()
  const sync = useSyncStatus()
  const [open, setOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuId = useId()

  useEffect(() => {
    if (!open) return
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  if (account.status !== 'signed-in') return null
  const user = account.account.user
  const name = shownName(user)
  const badge = syncBadge(sync)
  const lang = hasBengali(name) ? 'bn' : undefined

  const closeMenu = (restoreFocus = true) => {
    setOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
    const index = items.indexOf(document.activeElement as HTMLElement)
    const move = (to: number) => { event.preventDefault(); items[(to + items.length) % items.length]?.focus() }
    if (event.key === 'ArrowDown') move(index + 1)
    else if (event.key === 'ArrowUp') move(index - 1)
    else if (event.key === 'Home') move(0)
    else if (event.key === 'End') move(items.length - 1)
    else if (event.key === 'Escape') {
      // Close only the menu, not the mobile navigation behind it.
      event.preventDefault()
      event.stopPropagation()
      closeMenu()
    } else if (event.key === 'Tab') {
      event.preventDefault()
      closeMenu()
    }
  }

  const signOut = async () => {
    setSigningOut(true)
    try { await accountService.signOut() } finally { setSigningOut(false) }
  }

  return <div className="sidebar-account" ref={wrapRef}>
    {open && <div ref={menuRef} id={menuId} className="account-menu" role="menu" aria-label="Account menu" onKeyDown={onMenuKeyDown}>
      <Link role="menuitem" tabIndex={-1} to="/account" onClick={() => { closeMenu(false); onNavigate() }}><CircleUserRound aria-hidden="true" /> Account</Link>
      <button role="menuitem" type="button" tabIndex={-1} aria-disabled={sync.state === 'syncing'} onClick={() => { if (sync.state !== 'syncing') syncNow(); closeMenu() }}><RefreshCw aria-hidden="true" /> Sync now</button>
      <button role="menuitem" type="button" tabIndex={-1} className="account-menu-danger" aria-disabled={signingOut} onClick={() => { if (!signingOut) void signOut() }}><LogOut aria-hidden="true" /> Sign out</button>
    </div>}
    <div className="account-card">
      <NavLink to="/account" className="account-card-link" title={`${name} · ${user.email}`} aria-label={`Signed in as ${name}, ${user.email}. ${badge.label}`} onClick={() => { setOpen(false); onNavigate() }}>
        <UserAvatar user={user} />
        <span className="account-card-text">
          <strong dir="auto" lang={lang}>{name}</strong>
          <small dir="ltr">{user.email}</small>
          <span className="sync-line" aria-hidden="true"><i className={`sync-dot sync-${badge.tone}`} />{badge.label}</span>
        </span>
      </NavLink>
      <button ref={triggerRef} type="button" className="account-card-menu" aria-label="Account menu" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => setOpen(current => !current)}>
        <ChevronUp aria-hidden="true" />
      </button>
    </div>
    {/* Only problems are announced; routine syncing every few minutes stays quiet. */}
    <span className="sr-only" aria-live="polite">{badge.tone === 'offline' || badge.tone === 'error' ? `Sync: ${badge.label}` : ''}</span>
  </div>
}
