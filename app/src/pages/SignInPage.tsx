import { useState, type FormEvent } from 'react'
import { Loader2 } from 'lucide-react'
import { Brand } from '@/components/Brand'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { accountService, ApiError } from '@/services/account'
import { isNativeApp } from '@/services/native'

type Mode = 'sign-in' | 'register'

function messageFor(error: unknown): string {
  if (error instanceof ApiError && error.code === 'invalid_input') {
    const details = error.details as { path: string; message: string }[] | undefined
    return details?.map(detail => detail.message).join(' ') || error.message
  }
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}

/** Shown instead of the dashboard until the user signs in (required since phase 8). */
export function SignInPage({ notice }: { notice?: string }) {
  const [mode, setMode] = useState<Mode>('sign-in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState<null | 'form' | 'google'>(null)
  const [waitingForBrowser, setWaitingForBrowser] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy('form')
    setError(null)
    try {
      if (mode === 'sign-in') await accountService.signIn(email.trim(), password)
      else await accountService.register(email.trim(), password, name.trim())
    } catch (caught) {
      setError(messageFor(caught))
    } finally {
      setBusy(null)
    }
  }

  const google = async () => {
    setBusy('google')
    setError(null)
    try {
      await accountService.signInWithGoogle(() => setWaitingForBrowser(true))
    } catch (caught) {
      setError(messageFor(caught))
    } finally {
      setBusy(null)
      setWaitingForBrowser(false)
    }
  }

  return <main className="sign-in-screen">
    <section className="sign-in-card panel" aria-labelledby="sign-in-title">
      <Brand />
      <h1 id="sign-in-title">{mode === 'sign-in' ? 'Sign in to Noor' : 'Create your Noor account'}</h1>
      <p className="sign-in-lead">Your reminders, messages and settings stay with your account, on this PC and on your other devices. Prayer times and the adhan keep working even when you are offline.</p>
      {notice && <p className="sign-in-notice" role="status">{notice}</p>}

      <Button type="button" variant="outline" className="sign-in-google" onClick={google} disabled={busy !== null || !isNativeApp()}>
        {busy === 'google' ? <Loader2 className="spin" aria-hidden="true" /> : <GoogleMark />}
        Continue with Google
      </Button>
      {waitingForBrowser && <p className="sign-in-hint" role="status">Finish signing in in your browser, then come back here.</p>}

      <div className="sign-in-divider" aria-hidden="true"><span>or with email</span></div>

      <form onSubmit={submit} className="sign-in-form" noValidate>
        {mode === 'register' && <label>Name<Input value={name} onChange={event => setName(event.target.value)} autoComplete="name" maxLength={80} /></label>}
        <label>Email<Input type="email" required value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" /></label>
        <label>Password<Input type="password" required minLength={8} value={password} onChange={event => setPassword(event.target.value)} autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'} />
          {mode === 'register' && <small>At least 8 characters.</small>}
        </label>
        {error && <p className="sign-in-error" role="alert">{error}</p>}
        <Button type="submit" disabled={busy !== null || !email || !password}>
          {busy === 'form' && <Loader2 className="spin" aria-hidden="true" />}
          {mode === 'sign-in' ? 'Sign in' : 'Create account'}
        </Button>
      </form>

      <p className="sign-in-switch">
        {mode === 'sign-in' ? 'New to Noor?' : 'Already have an account?'}{' '}
        <button type="button" onClick={() => { setMode(mode === 'sign-in' ? 'register' : 'sign-in'); setError(null) }}>
          {mode === 'sign-in' ? 'Create an account' : 'Sign in'}
        </button>
      </p>
      <p className="sign-in-privacy">Noor stores your email, name, your own messages, your list and rotation settings on its server. It never uploads your location or prayer history.</p>
    </section>
  </main>
}

function GoogleMark() {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" /><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" /><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" /><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" /></svg>
}
