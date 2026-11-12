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
