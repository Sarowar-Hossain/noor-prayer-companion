import { MarqueeLine } from '@/components/reminder/MarqueeLine'
import { useClockMs } from '@/hooks/use-clock-ms'
import { useReminderText } from '@/hooks/use-reminder-text'
import { displayText } from '@/lib/reminder'
import type { ReminderView } from '@/services/native'

/** The taskbar line as the native overlay draws it: one line, about 520 px wide, scrolling when longer. */
export function ReminderPreview({ view, paused }: { view: ReminderView | null; paused: boolean }) {
  const { t, language } = useReminderText()
  const now = useClockMs(30_000)
  if (!view) return <div className="reminder-preview is-empty" role="status">{t.previewEmpty}</div>
  const text = displayText(view, now, language)
  const solo = !view.reference
  return <div className={`reminder-preview${solo ? ' is-solo' : ''}${paused ? ' is-paused' : ''}`} aria-label={t.previewAria}>
    <span className="reminder-preview-mark" aria-hidden="true">✦</span>
    <span className="reminder-preview-copy">
      <MarqueeLine className="reminder-preview-text" text={paused && solo ? `⏸ ${text}` : text} rtl={view.rtl} />
      {view.reference && <span className="reminder-preview-ref">{paused ? `⏸ ${t.paused} · ` : ''}{view.reference}</span>}
    </span>
  </div>
}
