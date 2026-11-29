import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AudioLines, Bell, CircleUserRound, Calculator, LayoutDashboard, MapPinned, Menu, Monitor, Settings2, X } from 'lucide-react'
import { NavLink } from 'react-router'
import { Brand } from '@/components/Brand'
import { ReminderBanners } from '@/components/reminder/ReminderBanners'
import { SidebarAccount } from '@/components/SidebarAccount'
import { useSettings } from '@/context/settingsStore'
import { useIsMobile } from '@/hooks/use-mobile'

// Controls the mobile menu's focus trap cycles through (menu items that only the arrow keys reach are skipped).
const trapSelector = 'button:not([disabled]):not([tabindex="-1"]), a[href]:not([tabindex="-1"])'

const navigation = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/audio', label: 'Adhan & Audio', icon: AudioLines },
  { to: '/location', label: 'Location & Calculation', icon: MapPinned },
  { to: '/appearance', label: 'Appearance & Widget', icon: Monitor },
  { to: '/reminder', label: 'Taskbar Reminder', icon: Bell },
  { to: '/settings', label: 'General Settings', icon: Settings2 },
  { to: '/account', label: 'Account', icon: CircleUserRound },
]

export function AppShell({ children }: { children: ReactNode }) {
  const { settings } = useSettings()
  const isMobile = useIsMobile()
  const [menuOpen, setMenuOpen] = useState(false)
  const menuVisible = isMobile && menuOpen
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const sidebarRef = useRef<HTMLElement>(null)
  const mainRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!menuVisible) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    sidebarRef.current?.querySelector<HTMLElement>(trapSelector)?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (event.key === 'Escape') {
        event.preventDefault()
        setMenuOpen(false)
        menuButtonRef.current?.focus()
        return
      }
      if (event.key !== 'Tab') return
      const controls = Array.from(sidebarRef.current?.querySelectorAll<HTMLElement>(trapSelector) ?? [])
      const first = controls[0]
      const last = controls.at(-1)
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last?.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first?.focus()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [menuVisible])

  const closeMenu = () => {
    setMenuOpen(false)
    menuButtonRef.current?.focus()
  }
  const navigate = () => {
    setMenuOpen(false)
    if (isMobile) requestAnimationFrame(() => mainRef.current?.focus())
  }

  return <div className="app-shell">
    <a className="skip-link" href="#main-content">Skip to content</a>
    <header className="mobile-header"><Brand /><button ref={menuButtonRef} className="menu-button" aria-label={menuVisible ? 'Close navigation' : 'Open navigation'} aria-controls="primary-sidebar" aria-expanded={menuVisible} onClick={() => menuVisible ? closeMenu() : setMenuOpen(true)}>{menuVisible ? <X /> : <Menu />}</button></header>
    <aside ref={sidebarRef} id="primary-sidebar" className={`sidebar ${menuVisible ? 'is-open' : ''}`} role={menuVisible ? 'dialog' : undefined} aria-modal={menuVisible ? true : undefined} aria-label={menuVisible ? 'Navigation menu' : undefined} aria-hidden={isMobile && !menuVisible} inert={isMobile && !menuVisible}>
      <button className="sidebar-close" aria-label="Close navigation" onClick={closeMenu}><X /></button>
      <Brand />
      <nav aria-label="Main navigation">{navigation.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} end={to === '/'} onClick={navigate} className={({ isActive }) => isActive ? 'nav-link active' : 'nav-link'}><Icon aria-hidden="true" /><span>{label}</span></NavLink>)}</nav>
      <div className="sidebar-foot"><SidebarAccount onNavigate={navigate} /></div>
    </aside>
    {menuVisible && <button className="nav-scrim" aria-label="Close navigation" tabIndex={-1} onClick={closeMenu} />}
    <div className="workspace" inert={menuVisible}>
      <header className="topbar"><div className="location-summary"><span>Prayer location{settings.location ? ` · ${settings.location.timeZone}` : ''}</span><strong>{settings.location?.label ?? 'Not configured'}</strong></div><div className="offline-status" title="Prayer times are calculated on this PC and need no internet connection."><Calculator aria-hidden="true" /><span>Calculated on this PC</span></div></header>
      <main ref={mainRef} id="main-content" className="content" tabIndex={-1}><ReminderBanners />{children}</main>
    </div>
  </div>
}
