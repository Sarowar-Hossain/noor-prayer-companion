export function isNativeApp(): boolean {
  return Boolean(window.__TAURI__)
}

export function isNativeWidget(): boolean {
  return window.__TAURI__?.window.getCurrentWindow().label === 'widget'
}

export async function openDashboard(route: '/' | '/location' | '/appearance' | '/reminder' = '/'): Promise<void> {
  if (window.__TAURI__) {
    await window.__TAURI__.core.invoke('open_dashboard', { route })
    return
  }
  window.location.hash = route === '/' ? '#/' : `#${route}`
}

export async function resetNativeWidgetPosition(): Promise<void> {
  if (!window.__TAURI__) throw new Error('Widget positioning is available in the native Windows app.')
  await window.__TAURI__.core.invoke('reset_widget_position')
}

export async function startNativeWidgetDrag(): Promise<void> {
  if (!isNativeWidget()) throw new Error('Widget dragging is available in the native Windows widget.')
  await window.__TAURI__!.window.getCurrentWindow().startDragging()
}

export type ReminderVerse = {
  id: string
  surah: number
  ayah: number
  surahNameBn: string
  surahNameEn?: string
  arabicFull: string
  arabicExcerpt?: string
  meaningBn: string | null
  sourceUrl: string
}

export type ReminderCatalog = {
  catalogVersion: number
  arabicSource: { name: string; url: string; notice: string }
  bengaliSource: { name: string; url: string; notice: string } | null
  verses: ReminderVerse[]
}

export type PrayerKey = 'Fajr' | 'Dhuhr' | 'Asr' | 'Maghrib' | 'Isha'

/** Resolved natively: exactly what the taskbar line shows now. */
export type ReminderView = {
  id: string
  kind: 'verse' | 'custom' | 'prayer'
  text: string
  rtl: boolean
  reference: string
  isExcerpt: boolean
  favorite: boolean
  monitorId: string
  verse: { id: string; arabic: string; meaningBn: string | null } | null
  prayer: { name: PrayerKey; atMs: number } | null
}

export type ReminderStatus = { visible: boolean; hiddenReason: string | null; shownOn: string[]; snoozedUntil: number }

export type ReminderMonitor = { id: string; label: string; primary: boolean; width: number; height: number; hasTaskbar: boolean }

export type ReminderAction = 'next' | 'togglePause' | 'closeDetail' | 'resume' | 'snoozeHour' | 'snoozeToday' | 'disableCurrent' | 'toggleFavorite' | 'hide' | 'show'

export type ReminderDiagnostics = {
  windowsBuild: string
  appVersion: string
  logPath: string
  updatedAt: number
  monitors: {
    id: string
    label: string
    primary: boolean
    taskbar: { left: number; top: number; right: number; bottom: number }
    dpi: number
    autoHide: boolean
    startLeft: number | null
    widgetsRight: number | null
    lastIconRight: number | null
    trayLeft: number | null
    slot: 'left' | 'right' | null
    reason: string | null
  }[]
}

export async function loadReminderMonitors(): Promise<ReminderMonitor[]> {
  if (!window.__TAURI__) return []
  return window.__TAURI__.core.invoke<ReminderMonitor[]>('get_reminder_monitors')
}

let catalogRequest: Promise<ReminderCatalog | null> | undefined

/** The verified verse catalog is owned by the native app; browser previews have none. */
export function loadReminderCatalog(): Promise<ReminderCatalog | null> {
  if (!window.__TAURI__) return Promise.resolve(null)
  catalogRequest ??= window.__TAURI__.core.invoke<ReminderCatalog>('get_taskbar_catalog')
  return catalogRequest
}

/** What the taskbar of `monitor` (default: the primary one) is showing. */
export async function loadReminderView(monitor?: string): Promise<ReminderView | null> {
  if (!window.__TAURI__) return null
  return window.__TAURI__.core.invoke<ReminderView | null>('get_reminder_view', monitor ? { monitor } : {})
}

/** What the taskbar the user clicked is showing; used by the detail card. */
export async function loadDetailView(): Promise<ReminderView | null> {
  if (!window.__TAURI__) return null
  return window.__TAURI__.core.invoke<ReminderView | null>('get_detail_view')
}

export async function reminderShow(id: string): Promise<void> {
  if (!window.__TAURI__) return
  await window.__TAURI__.core.invoke('reminder_show', { id })
}

export async function reminderAction(action: ReminderAction): Promise<void> {
  if (!window.__TAURI__) return
  await window.__TAURI__.core.invoke('reminder_action', { action })
}

export async function openVerseSource(verseId: string): Promise<void> {
  if (!window.__TAURI__) throw new Error('Opening the source is available in the native Windows app.')
  await window.__TAURI__.core.invoke('open_verse_source', { verseId })
}

export async function openArabicSource(): Promise<void> {
  if (!window.__TAURI__) throw new Error('Opening the source is available in the native Windows app.')
  await window.__TAURI__.core.invoke('open_arabic_source')
}

export async function loadReminderStatus(): Promise<ReminderStatus | null> {
  if (!window.__TAURI__) return null
  return window.__TAURI__.core.invoke<ReminderStatus>('get_reminder_status')
}

export async function loadReminderDiagnostics(): Promise<ReminderDiagnostics | null> {
  if (!window.__TAURI__) return null
  return window.__TAURI__.core.invoke<ReminderDiagnostics>('get_reminder_diagnostics')
}

export async function openTaskbarSettings(): Promise<void> {
  if (!window.__TAURI__) return
  await window.__TAURI__.core.invoke('open_taskbar_settings')
}

export async function openReminderLog(): Promise<void> {
  if (!window.__TAURI__) return
  await window.__TAURI__.core.invoke('open_reminder_log')
}

/** Runs `handler` whenever the detail card is opened or retargeted to another taskbar. */
export function onReminderDetailOpened(handler: () => void): () => void {
  if (!window.__TAURI__) return () => {}
  let active = true
  let unlisten: (() => void) | undefined
  window.__TAURI__.event.listen('noor:reminder-detail-opened', () => { if (active) handler() })
    .then(dispose => { if (active) unlisten = dispose; else dispose() })
    .catch(() => {})
  return () => { active = false; unlisten?.() }
}

export function isReminderDetailWindow(): boolean {
  return window.__TAURI__?.window.getCurrentWindow().label === 'reminder-detail'
}
