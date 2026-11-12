import { useEffect } from 'react'
import { WidgetSurface } from '@/components/WidgetSurface'
import { isNativeWidget } from '@/services/native'

export function WidgetWindow() {
  useEffect(() => {
    document.documentElement.classList.add('widget-route-root')
    document.body.classList.add('widget-route-body')
    if (isNativeWidget()) document.body.classList.add('native-widget-body')
    return () => {
      document.documentElement.classList.remove('widget-route-root')
      document.body.classList.remove('widget-route-body', 'native-widget-body')
    }
  }, [])

  return <main className="widget-window" aria-label="Noor expanded prayer widget"><WidgetSurface interactive /></main>
}
