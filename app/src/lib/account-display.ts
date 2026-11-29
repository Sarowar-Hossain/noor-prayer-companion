// How the signed-in user is shown: name, initials, avatar address.

type Named = { displayName: string; email: string }

/** The name to show: the profile name, else the part of the email before "@". */
export function shownName(user: Named): string {
  const name = user.displayName.trim().replace(/\s+/g, ' ')
  return name || user.email.split('@')[0] || user.email
}

/** First word of the name, for greetings. */
export function firstName(user: Named): string {
  return shownName(user).split(' ')[0]
}

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null

/** First user-perceived character (so a Bengali conjunct or a vowel sign is never cut in half). */
function firstGrapheme(word: string): string {
  if (!word) return ''
  if (segmenter) return segmenter.segment(word)[Symbol.iterator]().next().value?.segment ?? ''
  return Array.from(word)[0] ?? ''
}

/**
 * Initials for the avatar: first and last word of a Latin-script name ("Md Sarowar Hossain" → "MH").
 * Other scripts (Bengali, Arabic…) get only the first letter, since their letters are wide and join up.
 */
export function initialsOf(user: Named): string {
  const words = shownName(user).split(' ').filter(word => /[\p{L}\p{N}]/u.test(word))
  if (words.length === 0) return '?'
  const first = firstGrapheme(words[0])
  const latin = /^\p{Script=Latin}/u.test(first)
  const letters = words.length === 1 || !latin ? first : first + firstGrapheme(words[words.length - 1])
  return letters.toLocaleUpperCase()
}

/** Does the name contain Bengali letters? Then it is marked lang="bn" so the right font and shaping are used. */
export const hasBengali = (text: string): boolean => /[ঀ-৿]/.test(text)

/** Google profile pictures live on googleusercontent.com (the only image host the app's security policy allows). */
export function safeAvatarUrl(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') return null
    if (parsed.hostname !== 'googleusercontent.com' && !parsed.hostname.endsWith('.googleusercontent.com')) return null
    return parsed.toString()
  } catch {
    return null
  }
}

export type SyncTone = 'ok' | 'busy' | 'offline' | 'error' | 'idle'

/** A short label and colour for the sync state shown in the sidebar. */
export function syncBadge(status: { state: 'idle' | 'syncing' | 'offline' | 'error'; lastSyncedAt: number | null }): { tone: SyncTone; label: string } {
  if (status.state === 'syncing') return { tone: 'busy', label: 'Syncing…' }
  if (status.state === 'offline') return { tone: 'offline', label: 'Offline' }
  if (status.state === 'error') return { tone: 'error', label: 'Sync problem' }
  return status.lastSyncedAt ? { tone: 'ok', label: 'Synced' } : { tone: 'idle', label: 'Not synced yet' }
}
