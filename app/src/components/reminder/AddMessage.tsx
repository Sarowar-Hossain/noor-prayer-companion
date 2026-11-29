import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useReminderText } from '@/hooks/use-reminder-text'
import { cleanLine, taskbarCharBudget } from '@/lib/reminder'
import { fill } from '@/lib/reminder-i18n'
import { reminderItemLimits } from '@/types/settings'

export function AddMessage({ count, onAdd }: { count: number; onAdd: (text: string, label: string) => boolean }) {
  const { t } = useReminderText()
  const [text, setText] = useState('')
  const [label, setLabel] = useState('')
  const [error, setError] = useState<string | null>(null)
  const submit = () => {
    if (!cleanLine(text)) { setError(t.typeFirst); return }
    if (!onAdd(text, label)) { setError(count >= reminderItemLimits.items ? fill(t.listFull, { max: reminderItemLimits.items }) : fill(t.tooLong, { max: reminderItemLimits.text })); return }
    setText(''); setLabel(''); setError(null)
  }
  const chars = taskbarCharBudget(cleanLine(label).length > 0)
  return <form className="reminder-add" onSubmit={event => { event.preventDefault(); submit() }}>
    <label htmlFor="reminder-new-text">{t.addLabel}</label>
    <div className="reminder-add-fields">
      <input id="reminder-new-text" type="text" value={text} maxLength={reminderItemLimits.text} placeholder={t.addTextPlaceholder} onChange={event => setText(event.target.value)} />
      <input aria-label={t.addLabelAria} type="text" value={label} maxLength={reminderItemLimits.label} placeholder={t.addLabelPlaceholder} onChange={event => setLabel(event.target.value)} />
      <Button type="submit">{t.addButton}</Button>
    </div>
    <small>{fill(t.addHint, { count: [...text].length, max: reminderItemLimits.text, chars })}</small>
    {error && <p className="form-note" role="alert">{error}</p>}
  </form>
}
