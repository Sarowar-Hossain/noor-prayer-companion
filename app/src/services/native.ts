export function isNativeApp(): boolean {
  return Boolean(window.__TAURI__)
}

export function isNativeWidget(): boolean {
  return window.__TAURI__?.window.getCurrentWindow().label === 'widget'
}

export async function openDashboard(route: '/' | '/location' | '/appearance' = '/'): Promise<void> {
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

/** Resolved natively: exactly what the taskbar line shows now. */
export type ReminderView = {
  id: string
  kind: 'verse' | 'custom'
  text: string
  rtl: boolean
  reference: string
  isExcerpt: boolean
  verse: { id: string; arabic: string; meaningBn: string | null } | null
}

export type ReminderStatus = { visible: boolean; hiddenReason: string | null; shownOn: string[] }

export type ReminderMonitor = { id: string; label: string; primary: boolean; width: number; height: number; hasTaskbar: boolean }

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

export async function loadReminderView(): Promise<ReminderView | null> {
  if (!window.__TAURI__) return null
  return window.__TAURI__.core.invoke<ReminderView | null>('get_reminder_view')
}

export async function reminderShow(id: string): Promise<void> {
  if (!window.__TAURI__) return
  await window.__TAURI__.core.invoke('reminder_show', { id })
}

export async function reminderAction(action: 'next' | 'togglePause' | 'closeDetail'): Promise<void> {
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

export function isReminderDetailWindow(): boolean {
  return window.__TAURI__?.window.getCurrentWindow().label === 'reminder-detail'
}
