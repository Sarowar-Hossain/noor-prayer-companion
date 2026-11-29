import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { PageHeader } from '@/components/PageHeader'
import { HelpPanel } from '@/components/reminder/HelpPanel'
import { LibraryPanel } from '@/components/reminder/LibraryPanel'
import { MessagesPanel } from '@/components/reminder/MessagesPanel'
import { RotationPanel } from '@/components/reminder/RotationPanel'
import { ScreensPanel } from '@/components/reminder/ScreensPanel'
import { StatusPanel } from '@/components/reminder/StatusPanel'
import type { ReminderTab } from '@/components/reminder/types'
import { useSettings } from '@/context/settingsStore'
import { useReminderCatalog } from '@/hooks/use-reminder-catalog'
import { useReminderStatus } from '@/hooks/use-reminder-status'
import { useReminderText } from '@/hooks/use-reminder-text'
import { isNativeApp, loadReminderMonitors, type ReminderMonitor } from '@/services/native'
import type { TaskbarReminderSettings } from '@/types/settings'

const tabOrder: ReminderTab[] = ['status', 'messages', 'library', 'rotation', 'screens', 'help']

export function ReminderPage() {
  const { settings, updateSettings } = useSettings()
  const { t } = useReminderText()
  const { catalog } = useReminderCatalog()
  const status = useReminderStatus()
  const [monitors, setMonitors] = useState<ReminderMonitor[]>([])
  const [tab, setTab] = useState<ReminderTab>('status')
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const reminder = settings.taskbarReminder
  const patch = (change: Partial<TaskbarReminderSettings>) =>
    updateSettings(current => ({ ...current, taskbarReminder: { ...current.taskbarReminder, ...change } }))

  useEffect(() => {
    if (!isNativeApp()) return
    let active = true
    const refresh = () => { loadReminderMonitors().then(next => { if (active) setMonitors(next) }).catch(() => {}) }
    refresh()
    const timer = window.setInterval(refresh, 5000)
    return () => { active = false; window.clearInterval(timer) }
  }, [])

  const labels: Record<ReminderTab, string> = { status: t.tabStatus, messages: t.tabMessages, library: t.tabLibrary, rotation: t.tabRotation, screens: t.tabScreens, help: t.tabHelp }
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!step && event.key !== 'Home' && event.key !== 'End') return
    event.preventDefault()
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabOrder.length - 1 : (index + step + tabOrder.length) % tabOrder.length
    setTab(tabOrder[next])
    tabRefs.current[tabOrder[next]]?.focus()
  }

  return <>
    <PageHeader eyebrow={t.pageEyebrow} title={t.pageTitle} description={t.pageDescription} />
    <section className="panel settings-panel reminder-settings">
      <div className="setting-row"><div><strong>{t.languageLabel}</strong><small>{t.languageHelp}</small></div>
        <div className="segmented" role="group" aria-label={t.languageLabel}>
          <button type="button" aria-pressed={reminder.uiLanguage === 'en'} onClick={() => patch({ uiLanguage: 'en' })}>{t.languageEnglish}</button>
          <button type="button" aria-pressed={reminder.uiLanguage === 'bn'} onClick={() => patch({ uiLanguage: 'bn' })}>{t.languageBengali}</button>
        </div></div>
      <div className="reminder-tabs" role="tablist" aria-label={t.tabsAria}>
        {tabOrder.map((id, index) => <button
          key={id}
          ref={element => { tabRefs.current[id] = element }}
          id={`reminder-tab-${id}`}
          type="button"
          role="tab"
          aria-selected={tab === id}
          aria-controls={`reminder-panel-${id}`}
          tabIndex={tab === id ? 0 : -1}
          onClick={() => setTab(id)}
          onKeyDown={event => onKeyDown(event, index)}
        >{labels[id]}</button>)}
      </div>
      <div id={`reminder-panel-${tab}`} role="tabpanel" aria-labelledby={`reminder-tab-${tab}`} tabIndex={0}>
        {tab === 'status' && <StatusPanel reminder={reminder} status={status} monitors={monitors} onNavigate={setTab} />}
        {tab === 'messages' && <MessagesPanel reminder={reminder} monitors={monitors} patch={patch} />}
        {tab === 'library' && <LibraryPanel reminder={reminder} catalog={catalog} patch={patch} />}
        {tab === 'rotation' && <RotationPanel reminder={reminder} patch={patch} />}
        {tab === 'screens' && <ScreensPanel reminder={reminder} monitors={monitors} status={status} catalog={catalog} patch={patch} />}
        {tab === 'help' && <HelpPanel status={status} />}
      </div>
    </section>
  </>
}
