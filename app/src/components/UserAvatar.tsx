import { useState } from 'react'
import { initialsOf, safeAvatarUrl } from '@/lib/account-display'
import type { AccountUser } from '@/services/account'

/**
 * The user's Google picture, or their initials when there is none, it cannot be loaded
 * (offline, blocked) or it is not on an allowed host. Decorative: the name is always
 * written next to it, so screen readers skip it.
 */
export function UserAvatar({ user, size = 'md' }: { user: Pick<AccountUser, 'displayName' | 'email' | 'avatarUrl'>; size?: 'md' | 'lg' }) {
  const url = safeAvatarUrl(user.avatarUrl)
  // Remember which address failed, so a new picture gets a fresh try without an effect.
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const showPicture = url !== null && failedUrl !== url
  return <span className={`user-avatar user-avatar-${size}`} aria-hidden="true">
    {showPicture
      ? <img src={url} alt="" referrerPolicy="no-referrer" draggable={false} onError={() => setFailedUrl(url)} />
      : <span className="user-avatar-initials">{initialsOf(user)}</span>}
  </span>
}
