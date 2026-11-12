import { useLocation } from 'react-router'
import App from '@/App'
import { SettingsProvider } from '@/context/SettingsContext'
import { AudioProvider } from '@/context/AudioContext'
import { WidgetWindow } from '@/components/WidgetWindow'

export default function Root() {
  const { pathname } = useLocation()
  return <SettingsProvider><AudioProvider>{pathname === '/widget' ? <WidgetWindow /> : <App />}</AudioProvider></SettingsProvider>
}
