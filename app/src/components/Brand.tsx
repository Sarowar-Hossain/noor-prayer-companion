import { MoonStar } from 'lucide-react'

export function Brand({ compact = false }: { compact?: boolean }) {
  return <div className="brand" aria-label="Noor Prayer Companion">
    <span className="brand-mark"><MoonStar aria-hidden="true" /></span>
    {!compact && <span><strong>NOOR</strong><small>Prayer companion</small></span>}
  </div>
}
