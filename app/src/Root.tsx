import { useLocation } from 'react-router'
import App from '@/App'
import { SettingsProvider } from '@/context/SettingsContext'
import { AudioProvider } from '@/context/AudioContext'
import { WidgetWindow } from '@/components/WidgetWindow'
import { ReminderDetailWindow } from '@/components/ReminderDetailWindow'

export default function Root() {
  const { pathname } = useLocation()
  return <SettingsProvider><AudioProvider>{pathname === '/widget' ? <WidgetWindow /> : pathname === '/reminder-card' ? <ReminderDetailWindow /> : <App />}</AudioProvider></SettingsProvider>
}
