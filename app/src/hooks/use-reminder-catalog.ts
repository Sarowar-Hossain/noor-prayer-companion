import { useEffect, useState } from 'react'
import { loadReminderCatalog, type ReminderCatalog } from '@/services/native'

export function useReminderCatalog(): { catalog: ReminderCatalog | null; loading: boolean } {
  const [catalog, setCatalog] = useState<ReminderCatalog | null>(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let active = true
    loadReminderCatalog().then(result => { if (active) setCatalog(result) }).catch(() => {}).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])
  return { catalog, loading }
}
